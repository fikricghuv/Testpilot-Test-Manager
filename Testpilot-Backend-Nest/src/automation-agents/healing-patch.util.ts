import { createHash } from "node:crypto";
import {
  analyzeAssertionIntegrity,
  type AssertionIntegrityReport,
  type IntegrityClassification
} from "./assertion-integrity.util";

export type HealingPatchCategory = "locator" | "wait" | "interaction" | "setup" | "other";

const VALID_CATEGORIES = new Set<HealingPatchCategory>([
  "locator",
  "wait",
  "interaction",
  "setup",
  "other"
]);

export interface HealingPatchEdit {
  category: HealingPatchCategory;
  originalSnippet: string;
  replacementSnippet: string;
  reason: string;
}

export interface HealingPatchProposal {
  diagnosis: string;
  rationale: string;
  evidence: string[];
  uncertain?: boolean;
  uncertaintyReason?: string;
  edits: HealingPatchEdit[];
}

export interface ChangedCodeRegion {
  startLine: number;
  endLine: number;
  category: HealingPatchCategory;
  reason: string;
}

export interface HealingPatchMetadata {
  baselineHash: string;
  proposedHash: string | null;
  proposal: HealingPatchProposal;
  unifiedDiff: string;
  diagnosis: string;
  rationale: string;
  evidence: string[];
  changedRegions: ChangedCodeRegion[];
  affectedAssertions: string[];
  classification: IntegrityClassification;
  integrityReasons: string[];
  patchStatus: "applied" | "blocked" | "rejected";
  createdAt: string;
  testcaseId: string | null;
  scriptVersionId?: string | null;
}

export type ApplyPatchResult =
  | {
      ok: true;
      patchedScript: string;
      integrity: AssertionIntegrityReport;
      metadata: HealingPatchMetadata;
    }
  | {
      ok: false;
      error: string;
      integrity?: AssertionIntegrityReport;
      metadata?: HealingPatchMetadata;
    };

export function sha256Script(content: string): string {
  return `sha256:${createHash("sha256").update(content, "utf8").digest("hex")}`;
}

function stripJsonFences(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/^```(?:json)?\s*\n([\s\S]*?)\n```$/i);
  return match ? match[1].trim() : trimmed;
}

export function parseAndValidatePatchProposal(
  rawText: string
): { ok: true; proposal: HealingPatchProposal } | { ok: false; error: string } {
  const cleaned = stripJsonFences(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        parsed = JSON.parse(cleaned.slice(start, end + 1));
      } catch {
        return { ok: false, error: "Healer did not return valid JSON patch proposal." };
      }
    } else {
      return { ok: false, error: "Healer did not return valid JSON patch proposal." };
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, error: "Patch proposal must be a JSON object." };
  }

  const obj = parsed as Record<string, unknown>;
  const diagnosis = typeof obj.diagnosis === "string" ? obj.diagnosis.trim() : "";
  const rationale = typeof obj.rationale === "string" ? obj.rationale.trim() : "";
  if (!diagnosis) return { ok: false, error: "Patch proposal missing non-empty 'diagnosis'." };
  if (!rationale) return { ok: false, error: "Patch proposal missing non-empty 'rationale'." };

  const evidence = Array.isArray(obj.evidence)
    ? obj.evidence.map((e) => String(e ?? "").trim()).filter(Boolean)
    : [];

  const uncertain = Boolean(obj.uncertain);
  const uncertaintyReason =
    typeof obj.uncertaintyReason === "string" && obj.uncertaintyReason.trim()
      ? obj.uncertaintyReason.trim()
      : undefined;

  if (!Array.isArray(obj.edits)) {
    return { ok: false, error: "Patch proposal missing 'edits' array." };
  }

  const edits: HealingPatchEdit[] = [];
  for (let i = 0; i < obj.edits.length; i++) {
    const rawEdit = obj.edits[i];
    if (!rawEdit || typeof rawEdit !== "object" || Array.isArray(rawEdit)) {
      return { ok: false, error: `Edit[${i}] must be an object.` };
    }
    const e = rawEdit as Record<string, unknown>;
    const category = String(e.category ?? "") as HealingPatchCategory;
    if (!VALID_CATEGORIES.has(category)) {
      return { ok: false, error: `Edit[${i}] has invalid category '${String(e.category)}'.` };
    }
    const originalSnippet = typeof e.originalSnippet === "string" ? e.originalSnippet : "";
    const replacementSnippet = typeof e.replacementSnippet === "string" ? e.replacementSnippet : "";
    const reason = typeof e.reason === "string" ? e.reason.trim() : "";
    if (!originalSnippet) {
      return { ok: false, error: `Edit[${i}] missing non-empty 'originalSnippet'.` };
    }
    if (!reason) {
      return { ok: false, error: `Edit[${i}] missing non-empty 'reason'.` };
    }
    edits.push({ category, originalSnippet, replacementSnippet, reason });
  }

  if (!uncertain && edits.length === 0) {
    return { ok: false, error: "Patch proposal contains 0 edits and is not marked uncertain." };
  }

  return {
    ok: true,
    proposal: {
      diagnosis,
      rationale,
      evidence,
      ...(uncertain ? { uncertain, uncertaintyReason } : {}),
      edits
    }
  };
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count += 1;
    pos = idx + needle.length;
  }
  return count;
}

export function buildUnifiedDiff(baseline: string, patched: string): string {
  const baseLines = baseline.split(/\r?\n/);
  const patchLines = patched.split(/\r?\n/);
  const out: string[] = ["--- baseline.spec.ts", "+++ healed.spec.ts"];
  const maxLen = Math.max(baseLines.length, patchLines.length);
  let i = 0;
  while (i < maxLen) {
    if (baseLines[i] === patchLines[i]) {
      i += 1;
      continue;
    }
    const start = i;
    while (i < maxLen && baseLines[i] !== patchLines[i]) {
      i += 1;
    }
    out.push(`@@ -${start + 1},${Math.max(0, i - start)} +${start + 1},${Math.max(0, i - start)} @@`);
    for (let j = start; j < i; j++) {
      if (j < baseLines.length) out.push(`-${baseLines[j]}`);
    }
    for (let j = start; j < i; j++) {
      if (j < patchLines.length) out.push(`+${patchLines[j]}`);
    }
  }
  return out.join("\n");
}

/**
 * Applies a validated HealingPatchProposal deterministically against baselineScript,
 * verifies baseline hash, rejects missing/ambiguous snippets, runs AST assertion integrity,
 * and blocks unsafe assertion mutations.
 */
export function applyConstrainedHealingPatch(params: {
  baselineScript: string;
  expectedBaselineHash?: string;
  proposal: HealingPatchProposal;
  testcaseId?: string | null;
  scriptVersionId?: string | null;
}): ApplyPatchResult {
  const { baselineScript, expectedBaselineHash, proposal, testcaseId = null, scriptVersionId = null } = params;
  const baselineHash = sha256Script(baselineScript);
  const createdAt = new Date().toISOString();

  if (expectedBaselineHash && expectedBaselineHash !== baselineHash) {
    return {
      ok: false,
      error: `Baseline script hash mismatch (expected ${expectedBaselineHash}, got ${baselineHash}).`
    };
  }

  if (proposal.uncertain) {
    return {
      ok: false,
      error: proposal.uncertaintyReason || "Healer reported insufficient evidence to produce a safe patch."
    };
  }

  let working = baselineScript;
  const changedRegions: ChangedCodeRegion[] = [];

  for (let i = 0; i < proposal.edits.length; i++) {
    const edit = proposal.edits[i];
    const occurrences = countOccurrences(working, edit.originalSnippet);
    if (occurrences === 0) {
      return {
        ok: false,
        error: `Edit[${i}] originalSnippet not found in script.`
      };
    }
    if (occurrences > 1) {
      return {
        ok: false,
        error: `Edit[${i}] originalSnippet is ambiguous (${occurrences} matches found); refusing non-unique edit.`
      };
    }

    const idx = working.indexOf(edit.originalSnippet);
    const startLine = working.slice(0, idx).split(/\r?\n/).length;
    const endLine = startLine + edit.replacementSnippet.split(/\r?\n/).length - 1;
    changedRegions.push({
      startLine,
      endLine,
      category: edit.category,
      reason: edit.reason
    });

    working = working.slice(0, idx) + edit.replacementSnippet + working.slice(idx + edit.originalSnippet.length);
  }

  const proposedHash = sha256Script(working);
  const unifiedDiff = buildUnifiedDiff(baselineScript, working);
  const integrity = analyzeAssertionIntegrity(baselineScript, working);

  const metadata: HealingPatchMetadata = {
    baselineHash,
    proposedHash,
    proposal,
    unifiedDiff,
    diagnosis: proposal.diagnosis,
    rationale: proposal.rationale,
    evidence: proposal.evidence,
    changedRegions,
    affectedAssertions: integrity.affectedAssertions,
    classification: integrity.classification,
    integrityReasons: integrity.reasons,
    patchStatus: integrity.classification === "BLOCKED" ? "blocked" : "applied",
    createdAt,
    testcaseId,
    scriptVersionId
  };

  if (integrity.classification === "BLOCKED") {
    return {
      ok: false,
      error: `Patch blocked by assertion semantic integrity check: ${integrity.reasons.join(" ")}`,
      integrity,
      metadata
    };
  }

  return {
    ok: true,
    patchedScript: working,
    integrity,
    metadata
  };
}
