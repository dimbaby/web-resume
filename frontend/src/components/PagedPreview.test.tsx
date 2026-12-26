import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ResumeDocument } from "../types";
import { PagedPreview, waitForImages } from "./PagedPreview";

const previewMock = vi.hoisted(() => vi.fn());
const removePages = vi.hoisted(() => vi.fn());
const destroy = vi.hoisted(() => vi.fn());

vi.mock("pagedjs", () => ({
  Previewer: class {
    chunker = { removePages };
    polisher = { styleEl: document.createElement("style"), destroy };
    preview(...args: unknown[]) {
      return previewMock(...args);
    }
  },
}));

const resumeDocument: ResumeDocument = {
  id: "resume-density",
  revision: 1,
  title: "密度分页测试",
  language: "zh",
  profile: { name: "林安", email: "", phone: "", photo_url: "" },
  appearance: {
    template: "reference",
    bullet_style: "triangle",
    density: {
      preset: "custom",
      page_margin_vertical_mm: 14,
      page_margin_horizontal_mm: 15,
      font_size_pt: 10.1,
      item_title_font_size_pt: 11.8,
      line_height: 1.34,
      paragraph_spacing_percent: 70,
      name_contact_gap_mm: 4.5,
    },
  },
  sections: [],
  warnings: [],
  source: { filename: "fixture.md", format: "md" },
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

describe("PagedPreview", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(".resume { color: black }")));
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    });
  });

  afterEach(() => {
    cleanup();
    previewMock.mockReset();
    removePages.mockClear();
    destroy.mockClear();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("does not wait forever for an image that already failed", async () => {
    const container = document.createElement("div");
    const image = document.createElement("img");
    Object.defineProperties(image, {
      complete: { configurable: true, value: true },
      naturalWidth: { configurable: true, value: 0 },
    });
    container.appendChild(image);

    await expect(waitForImages(container)).resolves.toBeUndefined();
  });

  it("keeps the text preview visible and blocks readiness when the photo fails", async () => {
    const onError = vi.fn();
    const onReady = vi.fn();
    const onPageCount = vi.fn();
    const doc = { ...resumeDocument, profile: { ...resumeDocument.profile, photo_url: "/api/assets/example.png" } };
    let loaded = false;
    previewMock.mockImplementation(async (_content: string, _stylesheets: unknown[], target: HTMLElement) => {
      const image = document.createElement("img");
      Object.defineProperties(image, { complete: { value: true }, naturalWidth: { value: loaded ? 100 : 0 } });
      target.append("仍可检查正文", image);
      return { total: 1 };
    });
    render(<PagedPreview document={doc} onPageCount={onPageCount} onReady={onReady} onError={onError} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("照片未能加载");
    expect(screen.getByText("仍可检查正文")).toBeVisible();
    expect(onPageCount).toHaveBeenLastCalledWith(0);
    expect(onReady).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledOnce();
    loaded = true;
    fireEvent.click(screen.getByText("重试排版"));
    await waitFor(() => expect(onReady).toHaveBeenCalledOnce());
    expect(onPageCount).toHaveBeenLastCalledWith(1);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("injects dynamic page margins into the Paged.js layout pass", async () => {
    previewMock.mockImplementation(
      async (_content: string, _stylesheets: unknown[], target: HTMLElement) => {
        target.appendChild(window.document.createElement("div"));
        return { total: 1 };
      },
    );
    const onPageCount = vi.fn();

    render(<PagedPreview document={resumeDocument} onPageCount={onPageCount} />);

    expect(onPageCount).toHaveBeenCalledWith(0);
    await waitFor(() => expect(previewMock).toHaveBeenCalledOnce());
    const stylesheets = previewMock.mock.calls[0][1] as Array<
      string | Record<string, string>
    >;
    expect(fetch).toHaveBeenCalledWith("/print.css");
    expect(Object.values(stylesheets[0])[0]).toBe(".resume { color: black }");
    expect(Object.values(stylesheets[1] as Record<string, string>)[0]).toContain(
      "margin: 14mm 15mm",
    );
    await waitFor(() => expect(onPageCount).toHaveBeenCalledWith(1));
  });

  it("keeps one active layout, ignores save metadata, and cleans up on exit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    previewMock.mockResolvedValue({ total: 1 });
    const { rerender, unmount } = render(<PagedPreview document={resumeDocument} />);
    await act(() => vi.advanceTimersByTimeAsync(200));
    rerender(<PagedPreview document={{ ...resumeDocument, revision: 8, updated_at: "later" }} zoom={0.6} />);
    await act(() => vi.advanceTimersByTimeAsync(300));
    expect(previewMock).toHaveBeenCalledOnce();
    expect(destroy).not.toHaveBeenCalled();
    rerender(<PagedPreview document={{ ...resumeDocument, profile: { ...resumeDocument.profile, name: "新名字" } }} />);
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(previewMock).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledOnce();
    expect(removePages).toHaveBeenCalledOnce();
    expect(destroy).toHaveBeenCalledOnce();
    unmount();
    expect(removePages).toHaveBeenCalledTimes(2);
    expect(destroy).toHaveBeenCalledTimes(2);
  });

  it("discards a late layout without reporting a stale page count", async () => {
    let finish!: (value: { total: number }) => void;
    previewMock.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const onReady = vi.fn();
    const { unmount } = render(<PagedPreview document={resumeDocument} onReady={onReady} />);
    await waitFor(() => expect(previewMock).toHaveBeenCalledOnce());
    unmount();
    await act(async () => finish({ total: 2 }));
    expect(onReady).not.toHaveBeenCalled();
    expect(destroy).toHaveBeenCalledOnce();
    expect(removePages).toHaveBeenCalledOnce();
  });

  it("allows a fresh layout after a failure and cleans failed resources", async () => {
    const onReady = vi.fn();
    const onError = vi.fn();
    previewMock.mockRejectedValueOnce(new Error("invalid layout")).mockResolvedValue({ total: 1 });
    render(<PagedPreview document={resumeDocument} onReady={onReady} onError={onError} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("排版失败");
    expect(onError).toHaveBeenCalledOnce();
    expect(destroy).toHaveBeenCalledOnce();
    expect(onReady).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "重试排版" }));
    await waitFor(() => expect(onReady).toHaveBeenCalledOnce());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("applies preview zoom outside the printable resume content", () => {
    previewMock.mockResolvedValue({ total: 1 });

    render(<PagedPreview document={resumeDocument} zoom={0.75} />);

    expect(screen.getByText("林安").closest(".paged-preview")).toHaveStyle({
      "--preview-zoom": "0.75",
    });
  });
});
