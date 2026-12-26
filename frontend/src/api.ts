import type {
  Material, StoredMaterial, ExchangeFormat, ResumeSection, LibraryEntry,
  ResumeDocument,
  ResumeLanguage,
  ResumeSummary,
  SectionKind,
} from "./types";

export type RevisionedResumeDocument = ResumeDocument & { revision: number };
export type Snapshot = {
  name: string; kind: "daily" | "manual" | "pre-restore" | "imported"; time: string; bytes: number;
};
export type WorkspaceSettings = {
  path: string; automatic: boolean; shared: boolean; standard: boolean; resumes: number; materials: number;
  version: string; history: Snapshot[]; platform?: "macOS-arm64" | "Windows-x64" | "source";
};
export type ReleaseInfo = { latest: string | null; newer: boolean; page: string; download: string | null };

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number, readonly code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

async function responseError(response: Response, fallback = "请求失败") {
  let message = `${fallback}（${response.status}）`;
  let code: string | undefined;
  try {
    const body = (await response.json()) as { detail?: string | { msg: string }[]; code?: string };
    code = body.code;
    if (body.detail) message = typeof body.detail === "string" ? body.detail :
      body.detail.map((problem) => problem.msg).join("；");
  } catch {
    // 保留通用错误信息。
  }
  return new ApiError(message, response.status, code);
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  if (!response.ok) {
    throw await responseError(response);
  }
  return (await response.json()) as T;
}

function write<T>(url: string, payload: unknown, method = "POST") {
  return request<T>(url, { method, headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload) });
}

export async function downloadExchange(url: string, filename: string) {
  const response = await fetch(url);
  if (!response.ok) throw await responseError(response, "导出失败");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await response.blob());
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

const settingsHeaders = { "X-Web-Resume": "settings" };
export const api = {
  settings: () => request<WorkspaceSettings>("/api/settings"),
  updates: () => request<ReleaseInfo>("/api/settings/updates", { headers: settingsHeaders, cache: "no-store" }),
  automatic: (enabled: boolean) => request<WorkspaceSettings>("/api/settings/automatic?enabled=" + enabled,
    { method: "PUT", headers: settingsHeaders }),
  snapshot: () => request<WorkspaceSettings>("/api/settings/snapshot", { method: "POST", headers: settingsHeaders }),
  restoreSnapshot: (name: string) => request<{safety_backup: string}>(
    "/api/settings/restore?name=" + encodeURIComponent(name), { method: "POST", headers: settingsHeaders }),
  create: (title: string, language: ResumeLanguage, sections: ResumeSection[], reuse_profile: boolean) =>
    write<ResumeDocument>("/api/resumes", { title, language, sections, reuse_profile }),
  materials: (trash: boolean) => request<StoredMaterial[]>("/api/library?trash=" + trash),
  saveMaterial: (value: Material, existing?: StoredMaterial) => existing
    ? write<StoredMaterial>("/api/library/" + existing.id, { ...value, revision: existing.revision }, "PUT")
    : write<StoredMaterial>("/api/library", value),
  trashMaterial: (entry: StoredMaterial) =>
    request<StoredMaterial>("/api/library/" + entry.id + (entry.deleted_at ? "/restore" : "") +
      "?revision=" + entry.revision, { method: entry.deleted_at ? "POST" : "DELETE" }),
  importLibrary: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<{added: number; skipped: number; language: ResumeLanguage; warnings: string[]}>(
      "/api/library/import", { method: "POST", body: form });
  },
  reparse: () => request<{added: number; failed: number}>("/api/library/reparse", { method: "POST" }),
  exportMaterials: (language: ResumeLanguage, format: ExchangeFormat) =>
    downloadExchange("/api/library/export?language=" + language + "&format=" + format,
      "library-" + language + "." + format),
  exportDocument: (doc: ResumeDocument, format: ExchangeFormat, profile: boolean) =>
    downloadExchange("/api/resumes/" + doc.id + "/exchange?format=" + format + "&include_profile=" + profile +
      "&revision=" + doc.revision,
      doc.title + "." + format),
  list: () => request<ResumeSummary[]>("/api/resumes"),
  get: (id: string, options?: { revision: number; signal: AbortSignal }) =>
    request<RevisionedResumeDocument>(`/api/resumes/${id}` + (options ? "?revision=" + options.revision : ""),
      options && { signal: options.signal }),
  import: (file: File, versionOnly = false, reuseProfile = true) => {
    const form = new FormData();
    form.append("file", file);
    const options = new URLSearchParams();
    if (versionOnly) options.set("capture", "false");
    if (!reuseProfile) options.set("reuse_profile", "false");
    const url = "/api/import" + (options.toString() ? "?" + options : "");
    return request<RevisionedResumeDocument>(url, { method: "POST", body: form });
  },
  save: (document: RevisionedResumeDocument, options?: { confirmImport: boolean }) =>
    request<RevisionedResumeDocument>("/api/resumes/" + document.id + (options?.confirmImport ? "?confirm_import=true" : ""), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(document),
    }),
  rename: (id: string, title: string, revision: number) =>
    request<RevisionedResumeDocument>(`/api/resumes/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, revision }),
    }),
  remove: async (id: string, revision: number) => {
    const response = await fetch(`/api/resumes/${id}?revision=${revision}`, {
      method: "DELETE",
    });
    if (!response.ok) {
      let message = `删除失败（${response.status}）`;
      try {
        const body = (await response.json()) as { detail?: string };
        if (body.detail) message = body.detail;
      } catch {
        // 保留通用错误信息。
      }
      throw new Error(message);
    }
  },
  trash: () => request<ResumeSummary[]>("/api/trash"),
  restoreResume: (id: string, revision: number) =>
    request<RevisionedResumeDocument>(`/api/resumes/${id}/restore?revision=${revision}`, {
      method: "POST",
    }),
  purge: async (id: string, revision: number) => {
    const response = await fetch(`/api/resumes/${id}/purge?revision=${revision}`, {
      method: "DELETE",
    });
    if (!response.ok) throw await responseError(response, "永久删除失败");
  },
  duplicate: (id: string, title: string, revision: number) =>
    write<ResumeDocument>(`/api/resumes/${id}/duplicate`, { title, revision }),
  saveAs: (draft: ResumeDocument) =>
    write<ResumeDocument>(`/api/resumes/${draft.id}/save-as`, draft),
  photo: (id: string, file: File, revision: number) => {
    const form = new FormData();
    form.append("file", file);
    form.append("revision", String(revision));
    return request<RevisionedResumeDocument>(`/api/resumes/${id}/photo`, {
      method: "POST",
      body: form,
    });
  },
  exportPdf: async (id: string, revision: number) => {
    const response = await fetch(`/api/resumes/${id}/export/pdf?revision=${revision}`, { method: "POST" });
    if (!response.ok) throw await responseError(response, "PDF 导出失败");
    return response.blob();
  },
  backup: async () => {
    const response = await fetch("/api/backup", { method: "POST" });
    if (!response.ok) throw await responseError(response, "备份失败");
    const disposition = response.headers.get("Content-Disposition") ?? "";
    const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
    const plainName = disposition.match(/filename="?([^";]+)"?/i)?.[1];
    return {
      blob: await response.blob(),
      filename: encoded ? decodeURIComponent(encoded) : plainName || "web-resume-backup.zip",
    };
  },
  restoreBackup: (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<{
      status: string;
      safety_backup: string;
      restored_files: number;
      quarantined_files: number;
    }>("/api/restore", {
      method: "POST",
      body: form,
    });
  },
  library: (filters?: {
    kind?: SectionKind;
    language?: ResumeLanguage;
    query?: string;
  }) => {
    const search = new URLSearchParams();
    if (filters?.kind) search.set("kind", filters.kind);
    if (filters?.language) search.set("language", filters.language);
    if (filters?.query?.trim()) search.set("query", filters.query.trim());
    const query = search.toString();
    const suffix = query ? `?${query}` : "";
    return request<LibraryEntry[]>(`/api/library${suffix}`);
  },
};
