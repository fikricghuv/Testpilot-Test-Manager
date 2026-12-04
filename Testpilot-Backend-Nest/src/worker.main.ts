import "reflect-metadata";

import * as dotenv from "dotenv";
import { existsSync } from "fs";
import { join } from "path";
const earlyEnvPath = [join(process.cwd(), ".env"), join(process.cwd(), "backend", ".env")].find(existsSync);
if (earlyEnvPath) dotenv.config({ path: earlyEnvPath });

import { BullModule } from "@nestjs/bullmq";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { json } from "express";
import { assertEncryptionKeyConfigured } from "./common/crypto.util";
import { getWorkerRole } from "./common/worker-role.util";
import { ConfigModule } from "./config/config.module";
import { AppConfigService } from "./config/app-config.service";
import { DatabaseModule } from "./database/database.module";
import { RequestCacheModule } from "./request-cache/request-cache.module";
import { RedisCacheModule } from "./cache/redis-cache.module";
import { RateLimitModule } from "./rate-limit/rate-limit.module";
import { AuditModule } from "./audit/audit.module";
import { AuthModule } from "./auth/auth.module";
import { StorageModule } from "./storage/storage.module";
import { LegacyModule } from "./legacy/legacy.module";
import { ScriptRunnerModule } from "./script-runner/script-runner.module";
import { AutomationAgentsModule } from "./automation-agents/automation-agents.module";
import { PerformanceTestsModule } from "./performance-tests/performance-tests.module";
import { InternalPlaywrightController } from "./script-runner/internal-playwright.controller";

@Controller("/internal")
class InternalK6HealthController {
  @Get("/health")
  health() {
    return { status: "ok", role: "k6" };
  }
}

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    RequestCacheModule,
    RedisCacheModule,
    RateLimitModule,
    AuditModule,
    BullModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({ connection: { url: config.redisUrl } })
    }),
    AuthModule,
    StorageModule,
    LegacyModule,
    ScriptRunnerModule,
    AutomationAgentsModule,
    PerformanceTestsModule
  ],
  controllers: [InternalPlaywrightController]
})
class PlaywrightWorkerModule {}

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    RequestCacheModule,
    RedisCacheModule,
    RateLimitModule,
    AuditModule,
    BullModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({ connection: { url: config.redisUrl } })
    }),
    AuthModule,
    StorageModule,
    LegacyModule,
    PerformanceTestsModule
  ],
  controllers: [InternalK6HealthController]
})
class K6WorkerModule {}

async function bootstrapWorker() {
  assertEncryptionKeyConfigured();

  const role = getWorkerRole();
  if (role !== "playwright" && role !== "k6") {
    throw new Error(`worker.main.ts requires WORKER_ROLE=playwright or WORKER_ROLE=k6 (got "${role}").`);
  }

  const rootModule = role === "playwright" ? PlaywrightWorkerModule : K6WorkerModule;
  const defaultPort = role === "playwright" ? 7001 : 7002;
  const port = Number.parseInt(process.env.INTERNAL_RUNNER_PORT ?? String(defaultPort), 10) || defaultPort;

  const app = await NestFactory.create<NestExpressApplication>(rootModule, { cors: false, bodyParser: false });
  app.use(json({ limit: "20mb" }));
  app.disable("x-powered-by");

  await app.listen(port, "0.0.0.0");
  console.log(`Nest ${role} worker running on http://localhost:${port}`);

  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => {
      void (async () => {
        await app.close().catch(() => undefined);
        process.exit(0);
      })();
    });
  }
}

void bootstrapWorker();
