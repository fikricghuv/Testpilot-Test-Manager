import { forwardRef, Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module";
import { StorageModule } from "../storage/storage.module";
import { RagModule } from "../rag/rag.module";
import { IntegrationSyncModule } from "../integration-sync/integration-sync.module";
import { PlanLimitsModule } from "../plan-limits/plan-limits.module";
import { CustomFieldsModule } from "../custom-fields/custom-fields.module";
import { CustomTagsModule } from "../custom-tags/custom-tags.module";
import { AutomationAgentsModule } from "../automation-agents/automation-agents.module";
import { PerformanceTestsModule } from "../performance-tests/performance-tests.module";
import { DataValidationModule } from "../data-validation/data-validation.module";
import { AiEvalModule } from "../ai-eval/ai-eval.module";
import { ScriptRunnerModule } from "../script-runner/script-runner.module";
import { WelcomeEmailModule } from "../welcome-email/welcome-email.module";
import { LegacyService } from "./legacy.service";
import { SignupController } from "./signup.controller";
import { SignupService } from "./signup.service";
import { ZyraProgressService } from "./zyra-progress.service";
import { ZyraChatSessionService } from "./zyra-chat-session.service";
import { KbExtractionRunnerService } from "./kb-extraction-runner.service";
import { DocumentWorkflowController } from "./document-workflow.controller";
import { DocumentWorkflowService } from "./document-workflow.service";
import { FormRequestsController } from "./form-requests.controller";
import { FormRequestsService } from "./form-requests.service";
import { TeamTimelineController } from "./team-timeline.controller";
import { TeamTimelineService } from "./team-timeline.service";
import { BugsController } from "./bugs.controller";
import { BugsService } from "./bugs.service";
import { ReportsController } from "./reports.controller";
import { ReportsService } from "./reports.service";
import { KnowledgeController } from "./knowledge.controller";
import { KnowledgeService } from "./knowledge.service";
import { PlansCyclesController } from "./plans-cycles.controller";
import { PlansCyclesService } from "./plans-cycles.service";
import { IntegrationsLegacyController } from "./integrations-legacy.controller";
import { IntegrationsLegacyService } from "./integrations-legacy.service";
import { TestcasesController } from "./testcases.controller";
import { TestcasesService } from "./testcases.service";
import { WorkspaceProjectsController } from "./workspace-projects.controller";
import { WorkspaceProjectsService } from "./workspace-projects.service";
import { ZyraController } from "./zyra.controller";
import { AdminNotificationsController } from "./admin-notifications.controller";
import { ZyraAiService } from "./zyra-ai.service";
import { WeeklyReportController } from "./weekly-report.controller";
import { WeeklyReportService } from "./weekly-report.service";

@Module({
  imports: [
    AuthModule,
    StorageModule,
    RagModule,
    IntegrationSyncModule,
    PlanLimitsModule,
    WelcomeEmailModule,
    forwardRef(() => CustomFieldsModule),
    forwardRef(() => CustomTagsModule),
    forwardRef(() => AutomationAgentsModule),
    forwardRef(() => PerformanceTestsModule),
    forwardRef(() => DataValidationModule),
    forwardRef(() => AiEvalModule),
    forwardRef(() => ScriptRunnerModule)
  ],
  controllers: [SignupController, DocumentWorkflowController, FormRequestsController, TeamTimelineController, BugsController, ReportsController, KnowledgeController, PlansCyclesController, IntegrationsLegacyController, TestcasesController, WorkspaceProjectsController, ZyraController, AdminNotificationsController, WeeklyReportController],
  providers: [LegacyService, SignupService, ZyraProgressService, ZyraChatSessionService, KbExtractionRunnerService, DocumentWorkflowService, FormRequestsService, TeamTimelineService, BugsService, ReportsService, KnowledgeService, PlansCyclesService, IntegrationsLegacyService, TestcasesService, WorkspaceProjectsService, ZyraAiService, WeeklyReportService],
  exports: [LegacyService, DocumentWorkflowService, FormRequestsService, TeamTimelineService, BugsService, ReportsService, KnowledgeService, PlansCyclesService, IntegrationsLegacyService, TestcasesService, WorkspaceProjectsService, ZyraAiService, WeeklyReportService]
})
export class LegacyModule {}
