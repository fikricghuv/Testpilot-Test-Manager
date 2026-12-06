import { forwardRef, Module } from "@nestjs/common";
import { LegacyModule } from "../legacy/legacy.module";
import { PlanLimitsModule } from "../plan-limits/plan-limits.module";
import { RateLimitModule } from "../rate-limit/rate-limit.module";
import { StorageModule } from "../storage/storage.module";
import { ComparisonEngineService } from "./comparison-engine.service";
import { DataParserService } from "./data-parser.service";
import { DataValidationController } from "./data-validation.controller";
import { DataValidationService } from "./data-validation.service";
import { DataValidationExportService } from "./export.service";
import { MappingService } from "./mapping.service";
import { VisionExtractorService } from "./vision-extractor.service";

@Module({
  imports: [
    forwardRef(() => LegacyModule),
    StorageModule,
    RateLimitModule,
    PlanLimitsModule
  ],
  controllers: [DataValidationController],
  providers: [
    DataValidationService,
    DataParserService,
    VisionExtractorService,
    MappingService,
    ComparisonEngineService,
    DataValidationExportService
  ],
  exports: [DataValidationService]
})
export class DataValidationModule {}
