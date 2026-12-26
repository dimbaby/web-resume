import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, api } from "./api";

describe("api", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps profile reuse independent of saving to the material library", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: vi.fn().mockResolvedValue({}) });
    vi.stubGlobal("fetch", fetchMock);
    const file = new File(["# Test"], "sample.md");
    await api.import(file);
    await api.import(file, false, false);
    await api.import(file, true, false);
    expect(fetchMock.mock.calls.map(call => call[0])).toEqual([
      "/api/import", "/api/import?reuse_profile=false", "/api/import?capture=false&reuse_profile=false",
    ]);
  });

  it("uploads the photo with the current revision", async () => {
    const response = {
      ok: true,
      json: vi.fn().mockResolvedValue({ id: "resume-1", revision: 4 }),
    } as unknown as Response;
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", fetchMock);

    await api.photo("resume-1", new File(["photo"], "photo.png"), 3);

    const [, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(options.method).toBe("POST");
    expect(options.body).toBeInstanceOf(FormData);
    expect((options.body as FormData).get("revision")).toBe("3");
    expect((options.body as FormData).get("file")).toBeInstanceOf(File);
  });

  it("keeps the HTTP status on API errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: false,
        status: 409,
        json: vi.fn().mockResolvedValue({ detail: "版本冲突" }),
      }),
    );

    const request = api.get("resume-1");
    await expect(request).rejects.toMatchObject({
      message: "版本冲突",
      status: 409,
    } satisfies Partial<ApiError>);
  });

  it("waits for the PDF response and returns its Blob", async () => {
    const pdf = new Blob(["pdf"], { type: "application/pdf" });
    const blob = vi.fn().mockResolvedValue(pdf);
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob });
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.exportPdf("resume-1", 0)).resolves.toBe(pdf);
    expect(fetchMock).toHaveBeenCalledWith("/api/resumes/resume-1/export/pdf?revision=0", {
      method: "POST",
    });
    expect(blob).toHaveBeenCalledOnce();
  });

  it("checks the displayed revision for copies and portable exports", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false, status: 409, json: async () => ({ detail: "简历已更新" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const doc = { id: "resume-1", revision: 3, title: "岗位版" } as Parameters<typeof api.exportDocument>[0];
    await expect(api.duplicate(doc.id, doc.title, doc.revision)).rejects.toMatchObject({ status: 409 });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ title: "岗位版", revision: 3 });
    await expect(api.exportDocument(doc, "json", false)).rejects.toMatchObject({ status: 409 });
    expect(fetchMock.mock.calls[1][0]).toBe("/api/resumes/resume-1/exchange?format=json&include_profile=false&revision=3");
  });

  it("encodes content library language, kind, and query filters", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue([]),
    });
    vi.stubGlobal("fetch", fetchMock);

    await api.library({ kind: "project", language: "en", query: "  C++ 数据  " });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/library?kind=project&language=en&query=C%2B%2B+%E6%95%B0%E6%8D%AE",
      undefined,
    );
  });
});
