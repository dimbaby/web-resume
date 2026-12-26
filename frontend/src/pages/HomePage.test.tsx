import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import { api } from "../api";
import { HomePage } from "./HomePage";

vi.mock("../api", () => ({ api: { list: vi.fn(), trash: vi.fn(), get: vi.fn() } }));

afterEach(() => { cleanup(); vi.resetAllMocks(); });

function openLibrary() {
  return render(<MemoryRouter><HomePage /></MemoryRouter>);
}

describe("版本库", () => {
  it("recovers stalled archive scrolling without doubling a native scroll or intercepting zoom", async () => {
    vi.mocked(api.list).mockResolvedValue([]);
    vi.mocked(api.trash).mockResolvedValue([]);
    openLibrary();
    await screen.findByText("导入第一份简历");
    const archive = screen.getByRole("region", { name: "全部简历" });
    Object.defineProperties(archive, { scrollHeight: { value: 2400 }, clientHeight: { value: 500 } });
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    fireEvent.wheel(archive, { deltaY: 100 });
    await nextFrame();
    expect(archive.scrollTop).toBe(100);
    fireEvent.wheel(archive, { deltaY: 60 });
    archive.scrollTop = 160;
    await nextFrame();
    expect(archive.scrollTop).toBe(160);
    fireEvent.wheel(archive, { deltaY: 80, ctrlKey: true });
    await nextFrame();
    expect(archive.scrollTop).toBe(160);
    fireEvent.wheel(archive, { deltaY: -4, deltaMode: 1 });
    await nextFrame();
    expect(archive.scrollTop).toBe(96);
  });

  it("opens the empty state without requesting a preview", async () => {
    vi.mocked(api.list).mockResolvedValue([]);
    vi.mocked(api.trash).mockResolvedValue([]);
    openLibrary();
    expect(await screen.findByText("导入第一份简历")).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });

  const doc = {
    id: "1", title: "岗位版", language: "zh" as const, updated_at: "2026-06-01T00:00:00Z",
    created_at: "2026-05-01T00:00:00Z", source_filename: "个人简历.md", revision: 1, section_count: 2,
  };

  it("shares the recent thumbnail and reloads only a changed revision on focus", async () => {
    vi.mocked(api.list).mockResolvedValueOnce([doc]).mockResolvedValueOnce([{ ...doc }])
      .mockResolvedValue([{ ...doc, revision: 2 }]);
    vi.mocked(api.trash).mockResolvedValue([]);
    vi.mocked(api.get).mockRejectedValue(new Error("缩略图暂不可用"));
    openLibrary();
    await screen.findByRole("button", { name: "编辑 岗位版" });
    expect(api.get).toHaveBeenCalledOnce();
    await act(async () => { fireEvent.focus(window); });
    expect(api.get).toHaveBeenCalledOnce();
    await act(async () => { fireEvent.focus(window); });
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("combines language and file filters and keeps recycle actions separate", async () => {
    vi.mocked(api.list).mockResolvedValue([doc, { ...doc, id: "2", title: "Designer", language: "en", source_filename: "CV.docx" }]);
    vi.mocked(api.trash).mockResolvedValue([{ ...doc, id: "3", title: "旧版" }]);
    vi.mocked(api.get).mockRejectedValue(new Error("预览暂不可用"));
    openLibrary();
    fireEvent.click(await screen.findByRole("button", { name: "列表视图" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "cv.Docx" } });
    expect(screen.getByRole("button", { name: "编辑 Designer" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "编辑 岗位版" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "中文" }));
    expect(screen.getByText("没有找到符合条件的简历")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /回收站/ }));
    expect(screen.getByRole("button", { name: "恢复 旧版" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "编辑 旧版" })).toBeNull();
  });
});
