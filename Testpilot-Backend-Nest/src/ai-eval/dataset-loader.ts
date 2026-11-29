import * as fs from "fs";
import * as path from "path";
import { GoldenDatasetItem } from "./ai-eval.types";
import { validateGoldenDatasetItem } from "./dataset-validator";

export class GoldenDatasetValidationError extends Error {
  constructor(
    public readonly fileName: string,
    public readonly schemaErrors: string[],
    public readonly crossFieldErrors: string[]
  ) {
    super(
      `Invalid Golden Dataset file ${fileName}:\n- ${[...schemaErrors, ...crossFieldErrors].join("\n- ")}`
    );
    this.name = "GoldenDatasetValidationError";
  }
}

/**
 * Loads and validates all Golden Dataset JSON files from the given directory
 * in deterministic datasetId order. Never skips invalid files.
 */
export function loadGoldenDataset(datasetDir: string): GoldenDatasetItem[] {
  if (!fs.existsSync(datasetDir)) {
    throw new Error(`Golden Dataset directory does not exist: ${datasetDir}`);
  }
  const files = fs
    .readdirSync(datasetDir)
    .filter((f) => f.endsWith(".json") && f !== "schema.json")
    .sort();
  if (files.length === 0) {
    throw new Error(`No Golden Dataset .json files found in: ${datasetDir}`);
  }

  const items: GoldenDatasetItem[] = [];
  const seenIds = new Set<string>();

  for (const file of files) {
    const fullPath = path.join(datasetDir, file);
    const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8")) as unknown;
    const validation = validateGoldenDatasetItem(parsed);
    if (!validation.valid) {
      throw new GoldenDatasetValidationError(
        file,
        validation.schemaErrors,
        validation.crossFieldErrors
      );
    }
    const item = parsed as GoldenDatasetItem;
    if (seenIds.has(item.datasetId)) {
      throw new Error(`Duplicate datasetId "${item.datasetId}" found in ${file}.`);
    }
    seenIds.add(item.datasetId);
    items.push(item);
  }

  return items.sort((a, b) => a.datasetId.localeCompare(b.datasetId));
}

/** Loads and validates a single Golden Dataset item by its datasetId. */
export function loadGoldenDatasetItemById(
  datasetDir: string,
  datasetId: string
): GoldenDatasetItem {
  const items = loadGoldenDataset(datasetDir);
  const found = items.find((i) => i.datasetId === datasetId);
  if (!found) {
    throw new Error(`Golden Dataset item "${datasetId}" not found in ${datasetDir}.`);
  }
  return found;
}
