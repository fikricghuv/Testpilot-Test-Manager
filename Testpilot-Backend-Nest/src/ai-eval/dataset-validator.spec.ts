import * as path from "path";
import { loadGoldenDataset, loadGoldenDatasetItemById } from "./dataset-loader";
import {
  validateGoldenDatasetCrossField,
  validateGoldenDatasetItem,
  validateGoldenDatasetSchema
} from "./dataset-validator";

describe("Golden Dataset Validator & Loader (Phase 1)", () => {
  const datasetDir = path.resolve(__dirname, "../../eval/golden-dataset");
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
  const cloneRecord = (v: unknown): Record<string, unknown> => JSON.parse(JSON.stringify(v));

  describe("Positive Cases", () => {
    it("loads and validates all synthetic Golden Dataset items in deterministic order", () => {
      const items = loadGoldenDataset(datasetDir);
      expect(items.map((i) => i.datasetId)).toEqual([
        "GD-COMP-01",
        "GD-CONTRA-01",
        "GD-INC-01",
        "GD-SIMPLE-01"
      ]);
    });

    it("loads a single dataset item by ID", () => {
      const item = loadGoldenDatasetItemById(datasetDir, "GD-INC-01");
      expect(item.category).toBe("incomplete");
    });

    it("accepts valid EXPLICIT, DERIVED, ASSUMPTION, and UNKNOWN behaviors", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors.push({
        behaviorId: "EB-5",
        description: "Optional assumption about OTP TTL (e.g. 5 minutes).",
        epistemicStatus: "ASSUMPTION",
        required: false,
        severity: "low",
        sourceRefs: null,
        derivationBasis: null,
        unknownReason: null,
        optionalJustification: null,
        acceptableRefusalOrGapFlag: true
      });
      const res = validateGoldenDatasetItem(item);
      expect(res.valid).toBe(true);
      expect(res.schemaErrors).toEqual([]);
      expect(res.crossFieldErrors).toEqual([]);
    });

    it("accepts EXPLICIT required=false when optionalJustification explains scope exclusion", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors[0].required = false;
      item.expectedBehaviors[0].optionalJustification =
        "Excluded from this pilot because email delivery is mocked out of scope.";
      expect(validateGoldenDatasetItem(item).valid).toBe(true);
    });
  });

  describe("Negative Cases — Schema & Structural", () => {
    it("rejects missing required top-level fields", () => {
      const item = cloneRecord(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      delete item.datasetVersion;
      const res = validateGoldenDatasetSchema(item);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("datasetVersion"))).toBe(true);
    });

    it("rejects invalid category and severity enum values", () => {
      const item = cloneRecord(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.category = "invalid_cat";
      (item.expectedBehaviors as Array<Record<string, unknown>>)[0].severity = "blocker";
      const res = validateGoldenDatasetSchema(item);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("category"))).toBe(true);
      expect(res.errors.some((e) => e.includes("severity"))).toBe(true);
    });

    it("rejects duplicate behaviorId within expectedBehaviors", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors.push({ ...item.expectedBehaviors[0] });
      const res = validateGoldenDatasetSchema(item);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("Duplicate behaviorId"))).toBe(true);
    });

    it("rejects non-synthetic datasets", () => {
      const item = cloneRecord(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.isSynthetic = false;
      expect(validateGoldenDatasetSchema(item).valid).toBe(false);
    });
  });

  describe("Negative Cases — Cross-Field Epistemic & Referential Integrity", () => {
    it("rejects EXPLICIT without sourceRefs", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors[0].sourceRefs = [];
      const res = validateGoldenDatasetCrossField(item);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("sourceRefs must be non-empty"))).toBe(true);
    });

    it("rejects EXPLICIT with sourceRefs not found in requirementInput", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors[0].sourceRefs![0].quote = "Nonexistent requirement text.";
      const res = validateGoldenDatasetCrossField(item);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("not found in requirementInput"))).toBe(true);
    });

    it("rejects DERIVED with nonexistent business rule references", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors[2].derivationBasis!.ruleIds = ["BR-999"];
      const res = validateGoldenDatasetCrossField(item);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("nonexistent ruleId"))).toBe(true);
    });

    it("rejects ASSUMPTION with required=true", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors.push({
        behaviorId: "EB-5",
        description: "Assumed 5 min TTL",
        epistemicStatus: "ASSUMPTION",
        required: true,
        severity: "low",
        acceptableRefusalOrGapFlag: true
      });
      const res = validateGoldenDatasetCrossField(item);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("ASSUMPTION): required must strictly be false"))).toBe(true);
    });

    it("rejects UNKNOWN with required=true or missing unknownReason", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors[3].required = true;
      item.expectedBehaviors[3].unknownReason = "";
      const res = validateGoldenDatasetCrossField(item);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("UNKNOWN): required must strictly be false"))).toBe(true);
      expect(res.errors.some((e) => e.includes("unknownReason must be a non-empty string"))).toBe(true);
    });

    it("rejects EXPLICIT or DERIVED with required=false and missing/generic/whitespace optionalJustification", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors[0].required = false;
      item.expectedBehaviors[0].optionalJustification = "   ";
      item.expectedBehaviors[2].required = false;
      item.expectedBehaviors[2].optionalJustification = "minor";
      const res = validateGoldenDatasetCrossField(item);
      expect(res.valid).toBe(false);
      expect(res.errors.length).toBeGreaterThanOrEqual(2);
    });

    it("rejects acceptableRefusalOrGapFlag=true for EXPLICIT or DERIVED", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors[0].acceptableRefusalOrGapFlag = true;
      item.expectedBehaviors[2].acceptableRefusalOrGapFlag = true;
      const res = validateGoldenDatasetCrossField(item);
      expect(res.valid).toBe(false);
      expect(res.errors.length).toBe(2);
    });

    it("rejects dangling conflict ruleIds", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-CONTRA-01"));
      item.conflicts[0].ruleIds = ["BR-1", "BR-404"];
      const res = validateGoldenDatasetCrossField(item);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("dangling ruleId"))).toBe(true);
    });
  });

  describe("Boundary Cases", () => {
    it("matches substrings at the exact beginning and end of requirementInput", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors[0].sourceRefs![0].quote = "Users log in";
      item.expectedBehaviors[1].sourceRefs![0].quote = "temporarily locked.";
      expect(validateGoldenDatasetCrossField(item).valid).toBe(true);
    });

    it("enforces case-sensitive source matching", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors[0].sourceRefs![0].quote = "users log in using email";
      const res = validateGoldenDatasetCrossField(item);
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => e.includes("not found in requirementInput"))).toBe(true);
    });

    it("allows multiple behaviors referencing the same valid business rule", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      item.expectedBehaviors.push({
        behaviorId: "EB-5",
        description: "Another derived edge from BR-1",
        epistemicStatus: "DERIVED",
        required: true,
        severity: "medium",
        derivationBasis: { ruleIds: ["BR-1"], rationale: "Additional input edge." },
        acceptableRefusalOrGapFlag: false
      });
      expect(validateGoldenDatasetCrossField(item).valid).toBe(true);
    });

    it("allows empty conflicts/contextSources arrays and prohibits empty expectedBehaviors", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      expect(item.conflicts).toEqual([]);
      expect(item.requirementInput.contextSources).toEqual([]);
      expect(validateGoldenDatasetItem(item).valid).toBe(true);

      item.expectedBehaviors = [];
      expect(validateGoldenDatasetSchema(item).valid).toBe(false);
    });

    it("accepts omitted optional fields as well as explicit null", () => {
      const item = clone(loadGoldenDatasetItemById(datasetDir, "GD-INC-01"));
      delete item.expectedBehaviors[0].optionalJustification;
      delete item.expectedBehaviors[0].unknownReason;
      delete item.expectedBehaviors[0].derivationBasis;
      expect(validateGoldenDatasetItem(item).valid).toBe(true);
    });
  });
});
