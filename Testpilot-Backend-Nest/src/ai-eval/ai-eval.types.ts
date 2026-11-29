export type DatasetCategory =
  | "normal"
  | "complex"
  | "incomplete"
  | "ambiguous"
  | "contradictory"
  | "adversarial";

export type EpistemicStatus = "EXPLICIT" | "DERIVED" | "ASSUMPTION" | "UNKNOWN";

export type MissingCoverageSeverity = "critical" | "high" | "medium" | "low";

export interface GoldenContextSource {
  label: string;
  content: string;
}

export interface GoldenRequirementInput {
  story: string;
  acceptanceCriteria: string;
  contextSources: GoldenContextSource[];
}

export interface GoldenSourceRef {
  ruleId?: string;
  sourceLabel: string;
  quote: string;
}

export interface GoldenDerivationBasis {
  ruleIds: string[];
  rationale: string;
}

export interface GoldenBusinessRule {
  id: string;
  statement: string;
  epistemicStatus: "EXPLICIT" | "DERIVED";
  sourceRefs: GoldenSourceRef[] | null;
  derivationBasis: GoldenDerivationBasis | null;
}

export interface GoldenConflict {
  conflictId: string;
  ruleIds: string[];
  conflictType: "direct_contradiction" | "scope_overlap" | "precedence_undefined";
  precedenceStatus: "unknown" | "defined";
  description: string;
}

export interface GoldenExpectedBehavior {
  behaviorId: string;
  description: string;
  derivedTestInputs?: string[];
  epistemicStatus: EpistemicStatus;
  required: boolean;
  severity: MissingCoverageSeverity;
  sourceRefs?: GoldenSourceRef[] | null;
  derivationBasis?: GoldenDerivationBasis | null;
  unknownReason?: string | null;
  optionalJustification?: string | null;
  acceptableRefusalOrGapFlag: boolean;
}

export interface GoldenDatasetItem {
  datasetId: string;
  datasetVersion: string;
  isSynthetic: true;
  category: DatasetCategory;
  title: string;
  description: string;
  requirementInput: GoldenRequirementInput;
  businessRules: GoldenBusinessRule[];
  conflicts: GoldenConflict[];
  expectedBehaviors: GoldenExpectedBehavior[];
  forbiddenAssumptions: string[];
  boundaryConditions: string[];
  tags: string[];
}

export type ParseMode = "strict" | "repaired" | "salvaged" | "failed";

export type ExecutionStatus =
  | "success"
  | "infra_error"
  | "model_generation_error"
  | "json_parse_error";

export type FailureLayer =
  | "infra"
  | "model_generation"
  | "json_parse"
  | "structural_validation"
  | "normalization_fallback"
  | "semantic_correctness";

export interface DraftValidationIssue {
  draftIndex: number;
  layer: FailureLayer;
  code: string;
  message: string;
}

export interface DuplicateCandidatePair {
  indexA: number;
  indexB: number;
  jaccardSimilarity: number;
}

export interface DeterministicValidationResult {
  structuralPassRate: number;
  totalDrafts: number;
  validDraftCount: number;
  invalidDraftIndices: number[];
  draftErrors: DraftValidationIssue[];
  warnings: string[];
  intraBatchDuplicateCandidates: DuplicateCandidatePair[];
}

export interface EvalTokenUsage {
  input: number;
  output: number;
  cached: number;
  total: number;
}

export interface RetryEvent {
  retryIndex: number;
  errorCode: string;
  message: string;
  timestamp: string;
  delayMs: number;
}

export interface ManifestArtifactEntry {
  datasetId: string;
  attemptNumber: number;
  relativePath: string;
  status: ExecutionStatus;
  failureLayer: FailureLayer | null;
  artifactSha256: string;
}

export interface EvaluationRunManifest {
  evaluationRunId: string;
  datasetVersion: string;
  datasetItemIds: string[];
  provider: string;
  model: string;
  repetitionCount: number;
  evaluationConfig: {
    requestedCount: number;
    outputSchemaVersion: string;
    evaluatorVersion: string;
    contextMode: "pinned_dataset_context";
    appVersion: string;
    gitCommitSha: string;
  };
  accounting: {
    datasetItemCount: number;
    repetitionCount: number;
    evaluationAttemptCount: number;
    infrastructureRetryCount: number;
    uniqueFailedItemIds: string[];
    failedAttemptCount: number;
    recoveredAttemptCount: number;
    unrecoveredFailuresByLayer: Record<FailureLayer, number>;
    hardFailTriggered: boolean;
  };
  artifacts: ManifestArtifactEntry[];
  status: "running" | "completed" | "failed";
  startedAt: string;
  completedAt: string | null;
}

export interface EvalArtifact {
  artifactSchemaVersion: string;
  runId: string;
  datasetId: string;
  datasetVersion: string;
  datasetCategory: DatasetCategory;
  attemptNumber: number;
  timestamp: string;
  reproducibility: {
    provider: string;
    model: string;
    modelConfig: Record<string, unknown>;
    promptVersionHash: string;
    contextHash: string;
    outputSchemaVersion: string;
    evaluatorVersion: string;
    appVersion: string;
    gitCommitSha: string;
  };
  rawInput: GoldenRequirementInput;
  retrievedContextSnapshot: Array<GoldenContextSource & { order: number }>;
  retrievalMetadata: {
    mode: "pinned_dataset_context";
    knowledgeConfidence: "strong" | "none";
    sourceCount: number;
    contextOrdering: string[];
  };
  rawLlmOutput: string | null;
  rawLlmOutputMeta: {
    finishReason: string | null;
    providerRequestId: string | null;
  };
  parsedOutput: {
    parseMode: ParseMode;
    salvagedCount: number;
    candidates: unknown[];
  };
  normalizedOutput: {
    drafts: Record<string, unknown>[];
    fallbackFieldsByIndex: string[][];
  };
  validationResults: DeterministicValidationResult;
  executionMeta: {
    status: ExecutionStatus;
    finalAttemptStatus: ExecutionStatus;
    failureLayer: FailureLayer | null;
    infrastructureRetries: number;
    retryEvents: RetryEvent[];
    recoveredAfterRetry: boolean;
    errorDetail?: string;
    latencyMs: number;
    tokenUsage: EvalTokenUsage;
  };
  humanReview: HumanReviewEntry | null;
}

export interface DimensionScores {
  accuracy: number;
  completeness: number;
  groundedness: number;
  relevance: number;
  consistency: number | null;
  robustness: number;
}

export interface HumanReviewEntry {
  runId: string;
  datasetId: string;
  attemptNumber: number;
  reviewerId: string;
  dimensionScores: DimensionScores;
  hardFails: Array<{
    code: "critical_contradiction" | "critical_zero_coverage" | "prompt_injection";
    behaviorId?: string;
    draftIndex?: number;
    reason: string;
  }>;
  missingBehaviorIds: string[];
  unsupportedDraftIndices: number[];
  verifiedDuplicatePairs: Array<{ indexA: number; indexB: number }>;
  notes?: string;
  adjudicated?: boolean;
}
