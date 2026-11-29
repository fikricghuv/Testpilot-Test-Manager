import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import {
  GoldenDatasetValidationError,
  loadGoldenDataset,
  loadGoldenDatasetItemById
} from "./dataset-loader";

describe("Golden Dataset Loader (Phase 1)", () => {
  const realDir = path.resolve(__dirname, "../../eval/golden-dataset");

  it("rejects duplicate datasetIds across files", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gd-dup-"));
    const sample = fs.readFileSync(path.join(realDir, "GD-INC-01.json"), "utf8");
    fs.writeFileSync(path.join(tmp, "a.json"), sample);
    fs.writeFileSync(path.join(tmp, "b.json"), sample);

    expect(() => loadGoldenDataset(tmp)).toThrow(/Duplicate datasetId/);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("never silently skips invalid files and surfaces structured validation errors", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gd-bad-"));
    const good = fs.readFileSync(path.join(realDir, "GD-INC-01.json"), "utf8");
    const bad = JSON.parse(good);
    bad.isSynthetic = false;
    fs.writeFileSync(path.join(tmp, "good.json"), good);
    fs.writeFileSync(path.join(tmp, "bad.json"), JSON.stringify(bad));

    expect(() => loadGoldenDataset(tmp)).toThrow(GoldenDatasetValidationError);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("throws when loadGoldenDatasetItemById cannot find the requested ID", () => {
    expect(() => loadGoldenDatasetItemById(realDir, "GD-DOES-NOT-EXIST")).toThrow(/not found/);
  });
});
