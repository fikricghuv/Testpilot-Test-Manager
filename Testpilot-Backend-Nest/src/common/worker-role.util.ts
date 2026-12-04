export type WorkerRole = "all" | "api" | "playwright" | "k6";
export type ProcessorTarget = "api" | "playwright" | "k6";

export function getWorkerRole(): WorkerRole {
  const raw = (process.env.WORKER_ROLE ?? "all").trim().toLowerCase();
  if (raw === "api" || raw === "playwright" || raw === "k6" || raw === "all") {
    return raw;
  }
  return "all";
}

export function isProcessorEnabled(target: ProcessorTarget): boolean {
  const role = getWorkerRole();
  return role === "all" || role === target;
}
