import * as dotenv from "dotenv";
import * as path from "path";
import { LegacyService } from "../legacy/legacy.service";
import { loadGoldenDataset } from "./dataset-loader";
import { EvalRunnerService } from "./eval-runner.service";

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

function getArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : undefined;
}

async function main() {
  const runsDir = path.resolve(__dirname, "../../eval/runs");
  const datasetDir = path.resolve(__dirname, "../../eval/golden-dataset");

  const legacy = new (LegacyService as unknown as new (...args: unknown[]) => LegacyService)(
    ...Array(22).fill(undefined)
  );
  const runner = new EvalRunnerService(legacy);

  const statusRunId = getArg("--status");
  if (statusRunId) {
    const check = runner.inspectRunIntegrity(path.join(runsDir, statusRunId));
    console.log(JSON.stringify({ ...check.manifest, verifiedCount: check.verifiedCount, corruptedPaths: check.corruptedPaths }, null, 2));
    return;
  }

  const provider = process.env.EVAL_PROVIDER || (process.env.DEEPSEEK_API_KEY ? "deepseek" : "openai");
  const model = process.env.EVAL_MODEL || process.env.MODEL || (provider === "deepseek" ? "deepseek-chat" : "gpt-4o");
  const apiKey = process.env.EVAL_API_KEY || (provider === "deepseek" ? process.env.DEEPSEEK_API_KEY || "" : "");
  const repetitions = Number(getArg("--k") || process.env.EVAL_REPETITIONS || "1");
  const itemsFlag = getArg("--items") || process.env.EVAL_ITEMS;
  const datasetItemIds = itemsFlag ? itemsFlag.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  const baseUrl = process.env.EVAL_BASE_URL || null;

  if (!apiKey && !["ollama", "lmstudio", "vllm"].includes(provider)) {
    throw new Error("EVAL_API_KEY is required to run the Phase 2 evaluation runner.");
  }

  const items = loadGoldenDataset(datasetDir);
  const runId = `pilot-${new Date().toISOString().replace(/[:.]/g, "-")}`;

  console.log(`Starting evaluation run ${runId} (${datasetItemIds?.join(",") || "all"} x ${repetitions} rep) using ${provider}/${model}...`);
  const artifacts = await runner.executeDataset(items, {
    runId,
    provider,
    model,
    apiKey,
    baseUrl,
    datasetItemIds,
    repetitions,
    outputDir: runsDir
  });

  const integrity = runner.inspectRunIntegrity(path.join(runsDir, runId));
  console.log(`Run complete: ${runId} (${artifacts.length} artifact(s), verified=${integrity.verifiedCount}, corrupted=${integrity.corruptedPaths.length}).`);
  console.log(`Manifest: ${path.join(runsDir, runId, "manifest.json")}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
