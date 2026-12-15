import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { CustomFieldsModule } from "../custom-fields/custom-fields.module";
import { CustomTagsModule } from "../custom-tags/custom-tags.module";
import { DataValidationModule } from "../data-validation/data-validation.module";
import { LegacyModule } from "../legacy/legacy.module";
import { PerformanceTestsModule } from "../performance-tests/performance-tests.module";
import { ScriptRunnerModule } from "../script-runner/script-runner.module";
import { McpController } from "./mcp.controller";
import { McpService } from "./mcp.service";

/**
 * TestPilot MCP module: the in-process MCP server exposed over HTTP.
 * Reuses LegacyService and domain modules for all data operations and the shared AuthMiddleware
 * (via AuthModule) for bearer-token resolution.
 */
@Module({
  imports: [
    LegacyModule,
    AuthModule,
    ScriptRunnerModule,
    CustomFieldsModule,
    CustomTagsModule,
    DataValidationModule,
    PerformanceTestsModule,
  ],
  controllers: [McpController],
  providers: [McpService]
})
export class McpModule {}
