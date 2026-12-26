import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { api } from "../api";
import { ArchiveNavigation, HomePage } from "./HomePage";

vi.mock("../api", () => ({ ApiError: class extends Error {}, api: {
  list: vi.fn(), trash: vi.fn(), get: vi.fn(), restoreBackup: vi.fn(), backup: vi.fn(), rename: vi.fn(),
} }));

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

  it("keeps restore modal open during recovery and reports the safety backup", async () => {
    vi.mocked(api.list).mockResolvedValue([]);
    vi.mocked(api.trash).mockResolvedValue([]);
    let finish!: (result: Awaited<ReturnType<typeof api.restoreBackup>>) => void;
    vi.mocked(api.restoreBackup).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const { container } = openLibrary();
    await screen.findByText("导入第一份简历");
    const file = new File(["backup"], "备份.zip");
    const input = container.querySelector<HTMLInputElement>('input[accept*=".zip"]')!;
    fireEvent.change(input, { target: { files: [file] } });
    expect(screen.getByRole("alertdialog")).toHaveTextContent("备份.zip");
    const start = screen.getByText("开始恢复");
    fireEvent.click(start);
    expect(start).toBeDisabled();
    expect(screen.getByText("取消")).toBeDisabled();
    fireEvent.click(start);
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.getByRole("alertdialog")).toHaveTextContent("请勿关闭窗口");
    expect(api.restoreBackup).toHaveBeenCalledOnce();
    await act(async () => finish({ status: "ok", restored_files: 3, quarantined_files: 2, safety_backup: "before.zip" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("已恢复 3 个附件");
    expect(screen.getByRole("status")).toHaveTextContent("2 个原附件已隔离保留");
    expect(screen.getByRole("status")).toHaveTextContent("backups/before.zip");
  });

  const doc = {
    id: "1", title: "岗位版", language: "zh" as const, updated_at: "2026-06-01T00:00:00Z",
    created_at: "2026-05-01T00:00:00Z", source_filename: "个人简历.md", revision: 1, section_count: 2,
  };

  it("retains a rejected name and retries without reopening the dialog", async () => {
    vi.mocked(api.list).mockResolvedValue([doc]);
    vi.mocked(api.trash).mockResolvedValue([]);
    vi.mocked(api.get).mockRejectedValue(new Error("无预览"));
    vi.mocked(api.rename).mockRejectedValueOnce(new TypeError("failed to fetch"))
      .mockResolvedValueOnce({ ...doc, title: "新版本", revision: 2 } as unknown as Awaited<ReturnType<typeof api.rename>>);
    openLibrary();
    fireEvent.click(await screen.findByRole("button", { name: "重命名 岗位版" }));
    const modal = within(screen.getByRole("dialog"));
    const input = modal.getByLabelText("版本名称");
    fireEvent.change(input, { target: { value: "字".repeat(121) } });
    fireEvent.click(modal.getByText("保存名称"));
    expect(modal.getByRole("alert")).toHaveTextContent("120");
    expect(api.rename).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "新版本" } });
    fireEvent.click(modal.getByText("保存名称"));
    expect(await modal.findByRole("alert")).toHaveTextContent("无法连接本地服务");
    expect(input).toHaveValue("新版本");
    fireEvent.click(modal.getByText("保存名称"));
    await screen.findByRole("button", { name: "编辑 新版本" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.rename).toHaveBeenLastCalledWith(doc.id, "新版本", 1);
  });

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

  it("restores search, language, view and position once when returning from an editor", async () => {
    vi.mocked(api.list).mockResolvedValue([doc]);
    vi.mocked(api.trash).mockResolvedValue([]);
    vi.mocked(api.get).mockRejectedValue(new Error("无预览"));
    render(<ArchiveNavigation><MemoryRouter><Routes>
      <Route path="/" element={<HomePage />} />
      <Route path="/edit/:id" element={<Link to="/">返回</Link>} />
    </Routes></MemoryRouter></ArchiveNavigation>);
    fireEvent.click(await screen.findByRole("button", { name: "列表视图" }));
    fireEvent.click(screen.getByRole("button", { name: "中文" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "岗位" } });
    const region = () => screen.getByRole("region", { name: "全部简历" });
    region().scrollTop = 421;
    fireEvent.click(screen.getByRole("button", { name: "编辑 岗位版" }));
    fireEvent.click(await screen.findByText("返回"));
    expect(await screen.findByRole("searchbox")).toHaveValue("岗位");
    expect(screen.getByRole("button", { name: "列表视图" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "中文" })).toHaveAttribute("aria-pressed", "true");
    expect(region().scrollTop).toBe(421);
    region().scrollTop = 602;
    await act(async () => { fireEvent.focus(window); });
    expect(region().scrollTop).toBe(602);
  });

  it("discards late responses and offers retry instead of a misleading empty state", async () => {
    let finish!: (rows: typeof doc[]) => void;
    vi.mocked(api.list).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockRejectedValueOnce(new Error("暂不可用")).mockResolvedValue([{ ...doc, title: "新名字" }]);
    vi.mocked(api.trash).mockResolvedValue([]);
    vi.mocked(api.get).mockRejectedValue(new Error("无预览"));
    openLibrary();
    fireEvent.focus(window);
    expect(await screen.findByRole("alert")).toHaveTextContent("暂不可用");
    expect(screen.queryByText("导入第一份简历")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    await screen.findByRole("button", { name: "编辑 新名字" });
    await act(async () => finish([doc]));
    expect(screen.queryByRole("button", { name: "编辑 岗位版" })).toBeNull();
    expect(screen.getByRole("button", { name: "编辑 新名字" })).toBeVisible();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
