import {
  DeterministicValidationResult,
  DraftValidationIssue,
  DuplicateCandidatePair,
  ParseMode
} from "./ai-eval.types";

const VALID_PRIORITIES = new Set(["P1", "P2", "P3"]);
const VALID_SEVERITIES = new Set(["Critical", "High", "Medium", "Low"]);
const PLACEHOLDER_EXPECTATIONS = new Set([
  "the workflow behaves as expected.",
  "works as expected.",
  "system works properly.",
  "expected result"
]);

function parseStepsArray(stepsJson: unknown): Array<{ action?: string; expected?: string }> {
  if (Array.isArray(stepsJson)) return stepsJson;
  if (typeof stepsJson !== "string") return [];
  try {
    const parsed = JSON.parse(stepsJson);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length > 2)
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Runs deterministic structural, normalization/fallback, and intra-batch duplicate
 * candidate checks on normalized Zyra drafts.
 */
export function validateGeneratedDrafts(params: {
  drafts: Record<string, unknown>[];
  fallbackFieldsByIndex: string[][];
  parseMode: ParseMode;
  salvagedCount: number;
}): DeterministicValidationResult {
  const { drafts, fallbackFieldsByIndex, parseMode, salvagedCount } = params;
  const draftErrors: DraftValidationIssue[] = [];
  const invalidDraftSet = new Set<number>();
  const warnings: string[] = [];

  if (parseMode === "salvaged") {
    warnings.push(`RESPONSE_SALVAGE_WARNING: ${salvagedCount} draft(s) recovered via per-object JSON salvage.`);
  } else if (parseMode === "repaired") {
    warnings.push("JSON_REPAIR_WARNING: LLM output required loose JSON repair before parsing.");
  }

  const draftTokens: Set<string>[] = [];

  drafts.forEach((draft, index) => {
    const fallbacks = fallbackFieldsByIndex[index] || [];
    for (const field of fallbacks) {
      invalidDraftSet.add(index);
      draftErrors.push({
        draftIndex: index,
        layer: "normalization_fallback",
        code: "FALLBACK_FIELD_USED",
        message: `Field "${field}" was missing/empty and replaced by a generic normalization fallback.`
      });
    }

    const title = String(draft.title || "").trim();
    if (!title) {
      invalidDraftSet.add(index);
      draftErrors.push({
        draftIndex: index,
        layer: "structural_validation",
        code: "EMPTY_TITLE",
        message: "Draft title is empty."
      });
    }

    const expectedSummary = String(draft.expectedSummary || "").trim();
    if (!expectedSummary || PLACEHOLDER_EXPECTATIONS.has(expectedSummary.toLowerCase())) {
      if (!fallbacks.includes("expectedSummary")) {
        invalidDraftSet.add(index);
        draftErrors.push({
          draftIndex: index,
          layer: "structural_validation",
          code: "PLACEHOLDER_EXPECTED_RESULT",
          message: "Draft expectedSummary is empty or generic placeholder."
        });
      }
    }

    const steps = parseStepsArray(draft.stepsJson);
    if (steps.length === 0 || steps.some((s) => !String(s?.action || "").trim())) {
      invalidDraftSet.add(index);
      draftErrors.push({
        draftIndex: index,
        layer: "structural_validation",
        code: "EMPTY_OR_INVALID_STEPS",
        message: "Draft must contain at least one step with a non-empty action."
      });
    }

    const priority = String(draft.priority || "").trim();
    if (!VALID_PRIORITIES.has(priority)) {
      invalidDraftSet.add(index);
      draftErrors.push({
        draftIndex: index,
        layer: "structural_validation",
        code: "INVALID_PRIORITY",
        message: `Invalid priority "${priority}"; expected P1, P2, or P3.`
      });
    }

    if (draft.severity !== null && draft.severity !== undefined) {
      const severity = String(draft.severity).trim();
      if (!VALID_SEVERITIES.has(severity)) {
        invalidDraftSet.add(index);
        draftErrors.push({
          draftIndex: index,
          layer: "structural_validation",
          code: "INVALID_SEVERITY",
          message: `Invalid severity "${severity}".`
        });
      }
    }

    const stepText = steps.map((s) => `${s?.action || ""} ${s?.expected || ""}`).join(" ");
    draftTokens.push(tokenize(`${title} ${stepText}`));
  });

  const intraBatchDuplicateCandidates: DuplicateCandidatePair[] = [];
  for (let i = 0; i < draftTokens.length; i++) {
    for (let j = i + 1; j < draftTokens.length; j++) {
      const sim = jaccard(draftTokens[i], draftTokens[j]);
      if (sim >= 0.65) {
        intraBatchDuplicateCandidates.push({
          indexA: i,
          indexB: j,
          jaccardSimilarity: Number(sim.toFixed(3))
        });
      }
    }
  }

  const totalDrafts = drafts.length;
  const invalidDraftIndices = Array.from(invalidDraftSet).sort((a, b) => a - b);
  const validDraftCount = Math.max(0, totalDrafts - invalidDraftIndices.length);
  const structuralPassRate = totalDrafts > 0 ? Number((validDraftCount / totalDrafts).toFixed(4)) : 0;

  return {
    structuralPassRate,
    totalDrafts,
    validDraftCount,
    invalidDraftIndices,
    draftErrors,
    warnings,
    intraBatchDuplicateCandidates
  };
}
