import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  it("opens the empty state without requesting a preview", async () => {
    vi.mocked(api.list).mockResolvedValue([]);
    vi.mocked(api.trash).mockResolvedValue([]);
    openLibrary();
    expect(await screen.findByText("导入第一份简历")).toBeInTheDocument();
    expect(api.get).not.toHaveBeenCalled();
  });

  it("combines language and file filters and keeps recycle actions separate", async () => {
    const doc = {
      id: "1", title: "岗位版", language: "zh" as const, updated_at: "2026-06-01T00:00:00Z",
      created_at: "2026-05-01T00:00:00Z", source_filename: "个人简历.md", revision: 1, section_count: 2,
    };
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
