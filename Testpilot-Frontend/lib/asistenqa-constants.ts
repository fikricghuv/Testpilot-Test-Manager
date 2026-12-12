export const ASISTENQA_QUICK_ACTIONS = [
  "reqAudit",
  "runSummary",
  "releaseCheck",
  "smoke",
  "gaps",
  "negative",
  "expected",
  "regression",
  "review",
  "edge",
  "api",
] as const;

export function asistenqaItemTag(stage: string, item: Record<string, unknown>): string {
  if (item.externalId) return String(item.externalId);
  if (item.key) return String(item.key);
  if (stage === "context:knowledge") return "DOC";
  if (stage === "context:requirements") return "REQ";
  if (stage === "context:qa_assessment") return "QA";
  if (stage === "context:cycles") return "RUN";
  if (stage === "context:release") return "REL";
  return "";
}
