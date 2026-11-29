import {
  DatasetCategory,
  EpistemicStatus,
  GoldenDatasetItem,
  GoldenExpectedBehavior,
  GoldenRequirementInput,
  MissingCoverageSeverity
} from "./ai-eval.types";

const VALID_CATEGORIES = new Set<DatasetCategory>([
  "normal",
  "complex",
  "incomplete",
  "ambiguous",
  "contradictory",
  "adversarial"
]);

const VALID_EPISTEMIC = new Set<EpistemicStatus>([
  "EXPLICIT",
  "DERIVED",
  "ASSUMPTION",
  "UNKNOWN"
]);

const VALID_SEVERITIES = new Set<MissingCoverageSeverity>([
  "critical",
  "high",
  "medium",
  "low"
]);

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  "datasetId",
  "datasetVersion",
  "isSynthetic",
  "category",
  "title",
  "description",
  "requirementInput",
  "businessRules",
  "conflicts",
  "expectedBehaviors",
  "forbiddenAssumptions",
  "boundaryConditions",
  "tags"
]);

const ALLOWED_EB_KEYS = new Set([
  "behaviorId",
  "description",
  "derivedTestInputs",
  "epistemicStatus",
  "required",
  "severity",
  "sourceRefs",
  "derivationBasis",
  "unknownReason",
  "optionalJustification",
  "acceptableRefusalOrGapFlag"
]);

const GENERIC_OPTIONAL_JUSTIFICATIONS = new Set([
  "less important",
  "minor",
  "secondary",
  "nice to have",
  "optional",
  "low priority"
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeWhitespaceCaseSensitive(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function collectSourceTextCaseSensitive(req: GoldenRequirementInput): string {
  return normalizeWhitespaceCaseSensitive(
    [
      req.story || "",
      req.acceptanceCriteria || "",
      ...(req.contextSources || []).map((s) => `${s.label} ${s.content}`)
    ].join(" ")
  );
}

function validateOptionalJustification(eb: GoldenExpectedBehavior, errors: string[]): void {
  const raw = eb.optionalJustification;
  if (!isNonEmptyString(raw)) {
    errors.push(
      `ExpectedBehavior ${eb.behaviorId}: required=false for ${eb.epistemicStatus} requires a non-empty optionalJustification.`
    );
    return;
  }
  const normalized = raw.replace(/\s+/g, " ").trim().toLowerCase().replace(/[.!]+$/, "");
  if (GENERIC_OPTIONAL_JUSTIFICATIONS.has(normalized) || normalized.split(" ").length < 3) {
    errors.push(
      `ExpectedBehavior ${eb.behaviorId}: optionalJustification "${raw}" is too generic; explain why it is excluded from required coverage.`
    );
  }
}

/**
 * Layer 1: JSON Schema Draft 2020-12 structural validation (mirrors eval/golden-dataset/schema.json).
 * Kept separate from cross-field epistemic validation so error sources remain identifiable.
 */
export function validateGoldenDatasetSchema(raw: unknown): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { valid: false, errors: ["Dataset item must be a JSON object."] };
  }

  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_TOP_LEVEL_KEYS.has(key)) {
      errors.push(`Unexpected top-level property "${key}".`);
    }
  }

  if (!isNonEmptyString(obj.datasetId)) errors.push("datasetId must be a non-empty string.");
  if (!isNonEmptyString(obj.datasetVersion)) errors.push("datasetVersion must be a non-empty string.");
  if (obj.isSynthetic !== true) errors.push("isSynthetic must be strictly true.");
  if (!VALID_CATEGORIES.has(obj.category as DatasetCategory)) {
    errors.push(`category must be one of: ${Array.from(VALID_CATEGORIES).join(", ")}.`);
  }
  if (!isNonEmptyString(obj.title)) errors.push("title must be a non-empty string.");
  if (!isNonEmptyString(obj.description)) errors.push("description must be a non-empty string.");

  const req = obj.requirementInput as Record<string, unknown> | undefined;
  if (!req || typeof req !== "object" || Array.isArray(req)) {
    errors.push("requirementInput must be an object.");
  } else {
    if (!isNonEmptyString(req.story)) errors.push("requirementInput.story must be a non-empty string.");
    if (typeof req.acceptanceCriteria !== "string") {
      errors.push("requirementInput.acceptanceCriteria must be a string.");
    }
    if (!Array.isArray(req.contextSources)) {
      errors.push("requirementInput.contextSources must be an array.");
    } else {
      req.contextSources.forEach((src, i) => {
        if (!src || typeof src !== "object" || !isNonEmptyString((src as Record<string, unknown>).label) || !isNonEmptyString((src as Record<string, unknown>).content)) {
          errors.push(`requirementInput.contextSources[${i}] must have non-empty label and content.`);
        }
      });
    }
  }

  if (!Array.isArray(obj.businessRules)) errors.push("businessRules must be an array.");
  if (!Array.isArray(obj.conflicts)) errors.push("conflicts must be an array.");
  if (!Array.isArray(obj.forbiddenAssumptions)) errors.push("forbiddenAssumptions must be an array.");
  if (!Array.isArray(obj.boundaryConditions)) errors.push("boundaryConditions must be an array.");
  if (!Array.isArray(obj.tags)) errors.push("tags must be an array.");

  if (!Array.isArray(obj.expectedBehaviors) || obj.expectedBehaviors.length === 0) {
    errors.push("expectedBehaviors must be a non-empty array.");
  } else {
    const seenBehaviorIds = new Set<string>();
    obj.expectedBehaviors.forEach((rawEb, i) => {
      if (!rawEb || typeof rawEb !== "object" || Array.isArray(rawEb)) {
        errors.push(`expectedBehaviors[${i}] must be an object.`);
        return;
      }
      const eb = rawEb as Record<string, unknown>;
      for (const key of Object.keys(eb)) {
        if (!ALLOWED_EB_KEYS.has(key)) {
          errors.push(`expectedBehaviors[${i}]: unexpected property "${key}".`);
        }
      }
      if (!isNonEmptyString(eb.behaviorId)) {
        errors.push(`expectedBehaviors[${i}].behaviorId must be a non-empty string.`);
      } else {
        if (seenBehaviorIds.has(eb.behaviorId)) {
          errors.push(`Duplicate behaviorId "${eb.behaviorId}".`);
        }
        seenBehaviorIds.add(eb.behaviorId);
      }
      if (!isNonEmptyString(eb.description)) {
        errors.push(`expectedBehaviors[${i}].description must be a non-empty string.`);
      }
      if (!VALID_EPISTEMIC.has(eb.epistemicStatus as EpistemicStatus)) {
        errors.push(`expectedBehaviors[${i}].epistemicStatus is invalid.`);
      }
      if (typeof eb.required !== "boolean") {
        errors.push(`expectedBehaviors[${i}].required must be a boolean.`);
      }
      if (!VALID_SEVERITIES.has(eb.severity as MissingCoverageSeverity)) {
        errors.push(`expectedBehaviors[${i}].severity must be critical, high, medium, or low.`);
      }
      if (typeof eb.acceptableRefusalOrGapFlag !== "boolean") {
        errors.push(`expectedBehaviors[${i}].acceptableRefusalOrGapFlag must be a boolean.`);
      }
    });
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Layer 2: Cross-field epistemic & referential integrity validation.
 * Enforces case-sensitive source substring matching and Phase 2.2.1 rules.
 */
export function validateGoldenDatasetCrossField(item: GoldenDatasetItem): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  const fullSourceText = collectSourceTextCaseSensitive(item.requirementInput);
  const ruleIds = new Set<string>();

  for (const rule of item.businessRules) {
    if (!isNonEmptyString(rule.id)) {
      errors.push("Every businessRule must have a non-empty id.");
      continue;
    }
    if (ruleIds.has(rule.id)) {
      errors.push(`Duplicate businessRule id: ${rule.id}.`);
    }
    ruleIds.add(rule.id);

    if (rule.epistemicStatus === "EXPLICIT") {
      if (!Array.isArray(rule.sourceRefs) || rule.sourceRefs.length === 0) {
        errors.push(`BusinessRule ${rule.id} (EXPLICIT) requires at least one sourceRef.`);
      } else {
        for (const ref of rule.sourceRefs) {
          if (
            !isNonEmptyString(ref.quote) ||
            !fullSourceText.includes(normalizeWhitespaceCaseSensitive(ref.quote))
          ) {
            errors.push(`BusinessRule ${rule.id}: sourceRef quote "${ref.quote}" not found in requirementInput.`);
          }
        }
      }
    }
  }

  for (const conflict of item.conflicts) {
    if (!Array.isArray(conflict.ruleIds) || conflict.ruleIds.length < 2) {
      errors.push(`Conflict ${conflict.conflictId} must reference at least 2 ruleIds.`);
      continue;
    }
    for (const rid of conflict.ruleIds) {
      if (!ruleIds.has(rid)) {
        errors.push(`Conflict ${conflict.conflictId}: dangling ruleId "${rid}".`);
      }
    }
  }

  for (const eb of item.expectedBehaviors) {
    if (eb.epistemicStatus === "EXPLICIT") {
      if (eb.acceptableRefusalOrGapFlag !== false) {
        errors.push(`ExpectedBehavior ${eb.behaviorId} (EXPLICIT): acceptableRefusalOrGapFlag must be false.`);
      }
      if (!Array.isArray(eb.sourceRefs) || eb.sourceRefs.length === 0) {
        errors.push(`ExpectedBehavior ${eb.behaviorId} (EXPLICIT): sourceRefs must be non-empty.`);
      } else {
        for (const ref of eb.sourceRefs) {
          if (ref.ruleId && !ruleIds.has(ref.ruleId)) {
            errors.push(`ExpectedBehavior ${eb.behaviorId}: dangling sourceRef ruleId "${ref.ruleId}".`);
          }
          if (
            !isNonEmptyString(ref.quote) ||
            !fullSourceText.includes(normalizeWhitespaceCaseSensitive(ref.quote))
          ) {
            errors.push(`ExpectedBehavior ${eb.behaviorId}: sourceRef quote "${ref.quote}" not found in requirementInput.`);
          }
        }
      }
      if (eb.required === false) {
        validateOptionalJustification(eb, errors);
      }
    }

    if (eb.epistemicStatus === "DERIVED") {
      if (eb.acceptableRefusalOrGapFlag !== false) {
        errors.push(`ExpectedBehavior ${eb.behaviorId} (DERIVED): acceptableRefusalOrGapFlag must be false.`);
      }
      if (
        !eb.derivationBasis ||
        !Array.isArray(eb.derivationBasis.ruleIds) ||
        eb.derivationBasis.ruleIds.length === 0
      ) {
        errors.push(`ExpectedBehavior ${eb.behaviorId} (DERIVED): derivationBasis.ruleIds must be non-empty.`);
      } else {
        for (const rid of eb.derivationBasis.ruleIds) {
          if (!ruleIds.has(rid)) {
            errors.push(`ExpectedBehavior ${eb.behaviorId}: derivationBasis references nonexistent ruleId "${rid}".`);
          }
        }
      }
      if (eb.required === false) {
        validateOptionalJustification(eb, errors);
      }
    }

    if (eb.epistemicStatus === "ASSUMPTION") {
      if (eb.required !== false) {
        errors.push(`ExpectedBehavior ${eb.behaviorId} (ASSUMPTION): required must strictly be false.`);
      }
      if (eb.acceptableRefusalOrGapFlag !== true) {
        errors.push(`ExpectedBehavior ${eb.behaviorId} (ASSUMPTION): acceptableRefusalOrGapFlag must be true.`);
      }
    }

    if (eb.epistemicStatus === "UNKNOWN") {
      if (eb.required !== false) {
        errors.push(`ExpectedBehavior ${eb.behaviorId} (UNKNOWN): required must strictly be false.`);
      }
      if (eb.acceptableRefusalOrGapFlag !== true) {
        errors.push(`ExpectedBehavior ${eb.behaviorId} (UNKNOWN): acceptableRefusalOrGapFlag must be true.`);
      }
      if (!isNonEmptyString(eb.unknownReason)) {
        errors.push(`ExpectedBehavior ${eb.behaviorId} (UNKNOWN): unknownReason must be a non-empty string.`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

/** Combined two-layer validator returning separated schemaErrors and crossFieldErrors. */
export function validateGoldenDatasetItem(raw: unknown): {
  valid: boolean;
  schemaErrors: string[];
  crossFieldErrors: string[];
  errors: string[];
} {
  const schema = validateGoldenDatasetSchema(raw);
  if (!schema.valid) {
    return {
      valid: false,
      schemaErrors: schema.errors,
      crossFieldErrors: [],
      errors: schema.errors
    };
  }
  const crossField = validateGoldenDatasetCrossField(raw as GoldenDatasetItem);
  return {
    valid: crossField.valid,
    schemaErrors: [],
    crossFieldErrors: crossField.errors,
    errors: crossField.errors
  };
}
