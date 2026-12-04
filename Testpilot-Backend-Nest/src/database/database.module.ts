import { Global, Module, OnApplicationShutdown } from "@nestjs/common";
import { Pool, type PoolConfig } from "pg";
import { AppConfigService } from "../config/app-config.service";
import { DatabaseService } from "./database.service";
import { PG_POOL } from "./database.tokens";

/**
 * The pool every request goes through.
 *
 * Exported separately from the provider so the timeout wiring is assertable without standing up a
 * Nest container — a pool with no statement timeout is invisible until the day it takes the instance
 * down, so it's worth a test that reads the options rather than trusting the call site.
 *
 * The two `*_timeout` keys are Postgres GUCs that node-postgres forwards as connection parameters,
 * not pg options — they act server-side, which is the point: a client-side `query_timeout` abandons
 * the query but leaves it running on the server, still holding its backend.
 */
export function poolOptions(config: AppConfigService): PoolConfig {
  return {
    connectionString: config.databaseUrl,
    user: config.databaseUser || undefined,
    password: config.databasePassword || undefined,
    max: config.databasePoolMax,
    connectionTimeoutMillis: config.databaseConnectionTimeoutMs,
    idleTimeoutMillis: config.databaseIdleTimeoutMs,
    statement_timeout: config.databaseStatementTimeoutMs,
    idle_in_transaction_session_timeout: config.databaseIdleInTransactionTimeoutMs
  };
}

const LOCAL_DB_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "host.docker.internal", "postgres", "db"]);

export function parseDatabaseHost(databaseUrl?: string | null): string | null {
  if (!databaseUrl) return null;
  try {
    return new URL(databaseUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isLocalDatabaseUrl(databaseUrl?: string | null): boolean {
  const host = parseDatabaseHost(databaseUrl);
  if (!host) return true;
  return LOCAL_DB_HOSTS.has(host);
}

/**
 * Prevents tests or local dev runs from silently mutating a shared/hosted database.
 * Test runs (`NODE_ENV=test`) against a non-local host are blocked unless `ALLOW_REMOTE_TEST_DB=true`.
 */
export function assertSafeDatabaseTarget(
  databaseUrl?: string | null,
  nodeEnv: string | undefined = process.env.NODE_ENV
): void {
  if (!databaseUrl || isLocalDatabaseUrl(databaseUrl)) return;
  const host = parseDatabaseHost(databaseUrl) ?? "unknown";
  if (nodeEnv === "test" && process.env.ALLOW_REMOTE_TEST_DB !== "true") {
    throw new Error(
      `[db] Refusing to run tests against non-local database host "${host}". ` +
        `Point DATABASE_URL to a local database or set ALLOW_REMOTE_TEST_DB=true to override.`
    );
  }
  if (nodeEnv !== "production") {
    console.warn(
      `[db] WARNING: DATABASE_URL points to non-local host "${host}" in ${nodeEnv || "development"} mode. ` +
        `Ensure you intend to read/write this database before running E2E or agent experiments.`
    );
  }
}

export function buildPool(config: AppConfigService): Pool {
  assertSafeDatabaseTarget(config.databaseUrl);
  const pool = new Pool(poolOptions(config));
  // An idle client erroring (a server-side disconnect, a cancelled statement) emits on the pool.
  // Without a listener Node treats it as an unhandled 'error' event and kills the process — so the
  // very protection added here would become a crash under the load it exists to survive.
  pool.on("error", (error) => {
    console.error("[db] idle client error", error.message);
  });
  return pool;
}

@Global()
@Module({
  providers: [
    {
      provide: PG_POOL,
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => buildPool(config)
    },
    DatabaseService
  ],
  exports: [PG_POOL, DatabaseService]
})
export class DatabaseModule implements OnApplicationShutdown {
  constructor(private readonly database: DatabaseService) {}

  async onApplicationShutdown() {
    await this.database.close();
  }
}
