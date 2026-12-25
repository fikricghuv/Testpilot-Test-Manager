import {
  api,
  API_BASE,
  downloadFileFromApi,
  fetchWithNetworkErrorMessage,
  formatApiError,
  type ApiErrorBody,
} from "./client";

export const FORM_REQUEST_TYPES = ["Project", "CR", "Adhoc", "Bug", "Hotfix"] as const;
export type FormRequestType = (typeof FORM_REQUEST_TYPES)[number];

export interface FormRequestRecord {
  id: string;
  projectId: string | null;
  projectName: string | null;
  period: string;
  seqNo: number;
  requestNumber: string;
  requestName: string;
  requestType: FormRequestType | string;
  requestBy: string;
  picQa: string;
  startDate: string;
  endDate: string;
  status: string;
  notes: string;
  originalPdfName: string | null;
  hasOriginalPdf: boolean;
  hasStampedPdf: boolean;
  stampX: number;
  stampY: number;
  stampFontSize: number;
  extractedMetadata: Record<string, unknown>;
  createdBy?: string | null;
  canEdit?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ExtractedFormRequestMetadata {
  requestName: string | null;
  requestType: FormRequestType | null;
  requestBy: string | null;
  productOwner: string | null;
  startDate: string | null;
  endDate: string | null;
  environment: string | null;
  description: string | null;
}

export async function listGlobalFormRequests(filters?: {
  period?: string;
  type?: string;
  picQa?: string;
  search?: string;
}): Promise<{ items: FormRequestRecord[]; periods: string[] }> {
  const qs = new URLSearchParams();
  if (filters?.period) qs.set("period", filters.period);
  if (filters?.type) qs.set("type", filters.type);
  if (filters?.picQa) qs.set("picQa", filters.picQa);
  if (filters?.search) qs.set("search", filters.search);
  const query = qs.toString();
  return api(`/api/form-requests${query ? `?${query}` : ""}`);
}

export async function createGlobalFormRequest(data: {
  requestName: string;
  requestType?: string;
  requestBy?: string;
  picQa?: string;
  startDate?: string;
  endDate?: string;
  status?: string;
  notes?: string;
  projectId?: string | null;
}): Promise<{ item: FormRequestRecord }> {
  return api("/api/form-requests", {
    method: "POST",
    body: data,
  });
}

export async function updateGlobalFormRequest(
  id: string,
  data: Partial<{
    requestName: string;
    requestType: string;
    requestBy: string;
    picQa: string;
    startDate: string;
    endDate: string;
    status: string;
    notes: string;
  }>
): Promise<{ item: FormRequestRecord }> {
  return api(`/api/form-requests/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: data,
  });
}

export async function deleteGlobalFormRequest(
  id: string,
  reason?: string
): Promise<{ ok: true; item?: FormRequestRecord }> {
  const qs = reason?.trim() ? `?reason=${encodeURIComponent(reason.trim())}` : "";
  return api(`/api/form-requests/${encodeURIComponent(id)}${qs}`, {
    method: "DELETE",
  });
}

export async function downloadFormRequestsCsv(filters?: {
  period?: string;
  type?: string;
  picQa?: string;
  search?: string;
}): Promise<void> {
  const qs = new URLSearchParams();
  if (filters?.period) qs.set("period", filters.period);
  if (filters?.type) qs.set("type", filters.type);
  if (filters?.picQa) qs.set("picQa", filters.picQa);
  if (filters?.search) qs.set("search", filters.search);
  const query = qs.toString();
  return downloadFileFromApi(
    `/api/form-requests/export${query ? `?${query}` : ""}`,
    "form-request-register.csv"
  );
}

export async function getProjectFormRequest(
  projectId: string
): Promise<{ item: FormRequestRecord | null }> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/form-request`);
}

export async function parseProjectFormRequestPdf(
  projectId: string,
  file: File
): Promise<{ fileName: string; metadata: ExtractedFormRequestMetadata }> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetchWithNetworkErrorMessage(
    `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/form-request/parse-pdf`,
    {
      method: "POST",
      credentials: "include",
      body: form,
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(formatApiError(res.status, err));
  }
  return res.json();
}

export async function saveProjectFormRequest(
  projectId: string,
  fields: {
    requestName: string;
    requestType: string;
    requestBy: string;
    picQa: string;
    startDate: string;
    endDate: string;
    status: string;
    notes: string;
    stampX?: number;
    stampY?: number;
    stampFontSize?: number;
  },
  file?: File | null
): Promise<{ item: FormRequestRecord }> {
  const form = new FormData();
  Object.entries(fields).forEach(([k, v]) => {
    if (v !== undefined && v !== null) {
      form.append(k, String(v));
    }
  });
  if (file) {
    form.append("file", file);
  }
  const res = await fetchWithNetworkErrorMessage(
    `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/form-request`,
    {
      method: "POST",
      credentials: "include",
      body: form,
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(formatApiError(res.status, err));
  }
  return res.json();
}

export async function updateProjectFormRequestStamp(
  projectId: string,
  coords: { stampX: number; stampY: number; stampFontSize: number }
): Promise<{ item: FormRequestRecord }> {
  return api(`/api/projects/${encodeURIComponent(projectId)}/form-request/stamp`, {
    method: "PATCH",
    body: coords,
  });
}

export function getProjectFormRequestPdfUrl(
  projectId: string,
  variant: "stamped" | "original" = "stamped",
  cacheBust?: string | number
): string {
  const qs = new URLSearchParams({ variant });
  if (cacheBust !== undefined) qs.set("v", String(cacheBust));
  return `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/form-request/pdf?${qs.toString()}`;
}

export async function fetchProjectFormRequestPdfBlobUrl(
  projectId: string,
  variant: "stamped" | "original" = "stamped"
): Promise<string> {
  const res = await fetchWithNetworkErrorMessage(
    `${API_BASE}/api/projects/${encodeURIComponent(projectId)}/form-request/pdf?variant=${variant}`,
    {
      method: "GET",
      credentials: "include",
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(formatApiError(res.status, err));
  }
  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export async function downloadProjectFormRequestPdf(
  projectId: string,
  variant: "stamped" | "original" = "stamped"
): Promise<void> {
  return downloadFileFromApi(
    `/api/projects/${encodeURIComponent(projectId)}/form-request/pdf?variant=${variant}&download=1`,
    variant === "original" ? "form-request-original.pdf" : "form-request-stamped.pdf"
  );
}

export async function downloadMergedQaAssessmentPdf(projectId: string): Promise<void> {
  return downloadFileFromApi(
    `/api/projects/${encodeURIComponent(projectId)}/qa-assessment/export/merged-pdf`,
    "qa-assessment-merged.pdf"
  );
}
