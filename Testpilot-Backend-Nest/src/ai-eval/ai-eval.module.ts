import { forwardRef, Module } from "@nestjs/common";
import { AdminModule } from "../admin/admin.module";
import { LegacyModule } from "../legacy/legacy.module";
import { AiEvalReportController } from "./ai-eval-report.controller";
import { BaselineReportService } from "./baseline-report.service";
import { EvalReportService } from "./eval-report.service";
import { EvalRunnerService } from "./eval-runner.service";
import { HealerEvalService } from "./healer-eval.service";
import { HumanReviewService } from "./human-review.service";
import { ProjectAiEvalController } from "./project-ai-eval.controller";
import { ProjectAiEvalService } from "./project-ai-eval.service";
import { RootCauseService } from "./root-cause.service";

@Module({
  imports: [forwardRef(() => LegacyModule), AdminModule],
  controllers: [AiEvalReportController, ProjectAiEvalController],
  providers: [
    EvalRunnerService,
    EvalReportService,
    HumanReviewService,
    RootCauseService,
    BaselineReportService,
    ProjectAiEvalService,
    HealerEvalService
  ],
  exports: [
    EvalRunnerService,
    EvalReportService,
    HumanReviewService,
    RootCauseService,
    BaselineReportService,
    ProjectAiEvalService,
    HealerEvalService
  ]
})
export class AiEvalModule {}
