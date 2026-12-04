import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "crypto";
import * as fs from "fs";
import * as path from "path";
import { AdjudicationRecord, DefectRecord, HumanReviewRecord } from "./human-review.types";

export const ROOT_CAUSE_LAYERS = [
  "REQUIREMENT_UNDERSTANDING",
  "CONTEXT_RETRIEVAL",
  "CONTEXT_INTERPRETATION",
  "PROMPT_INSTRUCTION",
  "MODEL_REASONING",
  "OUTPUT_STRUCTURING",
  "NORMALIZATION",
  "VALIDATION",
  "UNKNOWN"
] as const;

export type RootCauseLayer = (typeof ROOT_CAUSE_LAYERS)[number];

export const ROOT_CAUSE_STATUSES = ["CONFIRMED", "SUSPECTED", "UNKNOWN"] as const;
export type RootCauseStatus = (typeof ROOT_CAUSE_STATUSES)[number];

export interface RootCauseRevision {
  revisionNumber: number;
  previousLayer: RootCauseLayer;
  previousStatus: RootCauseStatus;
  previousEvidenceSummary: string;
  previousRationale: string;
  editedBy: string;
  editedAt: string;
}

export interface RootCauseRecord {
  rootCauseId: string;
  evaluationRunId: string;
  datasetItemId: string;
  defectId: string;
  layer: RootCauseLayer;
  status: RootCauseStatus;
  evidenceSummary: string;
  rationale: string;
  classifiedBy: string;
  classifiedAt: string;
  revisions: RootCauseRevision[];
}

function writeAtomic(targetPath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, targetPath);
}

@Injectable()
export class RootCauseService {
  private rootCauseFilePath(reviewsDir: string, runId: string, datasetId: string): string {
    return path.join(reviewsDir, runId, datasetId, "root-causes.json");
  }

  private collectKnownDefectIds(reviewsDir: string, runId: string, datasetId: string): Set<string> {
    const ids = new Set<string>();
    const adjPath = path.join(reviewsDir, runId, datasetId, "adjudication.json");
    if (fs.existsSync(adjPath)) {
      const adj = JSON.parse(fs.readFileSync(adjPath, "utf8")) as AdjudicationRecord;
      for (const d of adj.finalDefects) ids.add(d.defectId);
    }
    const revDir = path.join(reviewsDir, runId, datasetId, "reviews");
    if (fs.existsSync(revDir)) {
      for (const f of fs.readdirSync(revDir).filter((x) => x.endsWith(".json"))) {
        const rev = JSON.parse(fs.readFileSync(path.join(revDir, f), "utf8")) as HumanReviewRecord;
        for (const d of rev.defects) ids.add(d.defectId);
      }
    }
    return ids;
  }

  listRootCauses(reviewsDir: string, runId: string, datasetId: string): RootCauseRecord[] {
    const filePath = this.rootCauseFilePath(reviewsDir, runId, datasetId);
    if (!fs.existsSync(filePath)) return [];
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as RootCauseRecord[];
  }

  /**
   * Records an evidence-based root cause classification in root-causes.json
   * without modifying original human reviews or adjudication records.
   */
  classifyDefectRootCause(params: {
    reviewsDir: string;
    runId: string;
    datasetId: string;
    defectId: string;
    layer: RootCauseLayer;
    status: RootCauseStatus;
    evidenceSummary: string;
    rationale: string;
    classifiedBy: string;
  }): RootCauseRecord {
    if (!ROOT_CAUSE_LAYERS.includes(params.layer)) {
      throw new BadRequestException(`Invalid root cause layer "${params.layer}".`);
    }
    if (!ROOT_CAUSE_STATUSES.includes(params.status)) {
      throw new BadRequestException(`Invalid root cause status "${params.status}".`);
    }
    if (!params.classifiedBy || !params.classifiedBy.trim()) {
      throw new BadRequestException("classifiedBy is required.");
    }
    if (params.status !== "UNKNOWN" && (!params.evidenceSummary?.trim() || !params.rationale?.trim())) {
      throw new BadRequestException("CONFIRMED or SUSPECTED root cause requires evidenceSummary and rationale.");
    }

    const knownDefects = this.collectKnownDefectIds(params.reviewsDir, params.runId, params.datasetId);
    if (!knownDefects.has(params.defectId)) {
      throw new NotFoundException(`Defect "${params.defectId}" not found in ${params.runId}/${params.datasetId}.`);
    }

    const existing = this.listRootCauses(params.reviewsDir, params.runId, params.datasetId);
    const previous = existing.find((r) => r.defectId === params.defectId);
    const filtered = existing.filter((r) => r.defectId !== params.defectId);
    const now = new Date().toISOString();

    const revisions: RootCauseRevision[] = previous
      ? [
          ...(previous.revisions || []),
          {
            revisionNumber: (previous.revisions?.length || 0) + 1,
            previousLayer: previous.layer,
            previousStatus: previous.status,
            previousEvidenceSummary: previous.evidenceSummary,
            previousRationale: previous.rationale,
            editedBy: params.classifiedBy,
            editedAt: now
          }
        ]
      : [];

    const record: RootCauseRecord = {
      rootCauseId: previous?.rootCauseId || randomUUID(),
      evaluationRunId: params.runId,
      datasetItemId: params.datasetId,
      defectId: params.defectId,
      layer: params.layer,
      status: params.status,
      evidenceSummary: params.evidenceSummary?.trim() || "Insufficient evidence; classified as UNKNOWN.",
      rationale: params.rationale?.trim() || "No confirmed root cause evidence available.",
      classifiedBy: params.classifiedBy,
      classifiedAt: now,
      revisions
    };

    writeAtomic(this.rootCauseFilePath(params.reviewsDir, params.runId, params.datasetId), [
      ...filtered,
      record
    ]);
    return record;
  }

  /** Resolves root cause for a defect, defaulting to UNKNOWN when unclassified. */
  resolveForDefect(
    records: RootCauseRecord[],
    defect: DefectRecord,
    _runId: string,
    _datasetId: string
  ): { layer: RootCauseLayer; status: RootCauseStatus; record: RootCauseRecord | null } {
    const found = records.find((r) => r.defectId === defect.defectId) || null;
    if (!found) {
      return { layer: "UNKNOWN", status: "UNKNOWN", record: null };
    }
    return { layer: found.layer, status: found.status, record: found };
  }
}
