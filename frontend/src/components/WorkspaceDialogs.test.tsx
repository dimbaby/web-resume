import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../api";
import type { StoredMaterial } from "../types";
import { CreateDialog, ExportDialog, MaterialDialog } from "./WorkspaceDialogs";

const entry: StoredMaterial = {
  id: "source", revision: 3, language: "zh", section_kind: "project", section_title: "项目经历",
  item: {
    id: "test", title: [{ text: "实习项目" }], subtitle: [], date: "",
    title_style: { bold: true, italic: false }, subtitle_style: { bold: false, italic: true },
    bullets: [{ id: "a", content: [{ text: "设计" }] }, { id: "b", content: [{ text: "研究" }] }],
  },
  source_resume_id: "", source_resume_title: "", source_filename: "",
  deleted_at: null, created_at: "", updated_at: "",
};

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("素材与简历", () => {
  it("creates a snapshot from only one checked bullet, with no automatic profile inclusion", async () => {
    const list = vi.spyOn(api, "library").mockResolvedValue([entry]);
    const create = vi.spyOn(api, "create").mockRejectedValue(new Error("测试提示"));
    render(<MemoryRouter><CreateDialog initial="zh" fromLibrary onClose={vi.fn()} /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("版本名称"), { target: { value: "测试版本" } });
    fireEvent.click(await screen.findByText("项目经历"));
    fireEvent.click(screen.getByText("实习项目"));
    expect(screen.getByText("创建并编辑")).toBeDisabled();
    fireEvent.click(screen.getByText("设计"));
    fireEvent.click(screen.getByText("创建并编辑"));
    expect(list).toHaveBeenCalledWith({ language: "zh" });
    await screen.findByText("测试提示");
    const [title, lang, sections, reuse] = create.mock.calls[0];
    expect([title, lang, reuse]).toEqual(["测试版本", "zh", false]);
    expect(sections[0].items[0].bullets).toHaveLength(1);
    expect(sections[0].items[0].bullets[0].id).not.toBe("a");
    expect(entry.item.bullets).toHaveLength(2);
  });

  it("keeps the original item independent and preserves unsaved edits on conflicts", async () => {
    const save = vi.spyOn(api, "saveMaterial").mockRejectedValue(new Error("内容冲突"));
    const draft = { language: entry.language, section_title: entry.section_title,
      section_kind: entry.section_kind, item: entry.item };
    const close = vi.fn();
    render(<MaterialDialog draft={draft} existing={entry} onClose={close} onSaved={close} />);
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "修改版" } });
    fireEvent.click(screen.getAllByLabelText("删除要点")[0]);
    fireEvent.click(screen.getByText("保存素材"));
    expect(await screen.findByRole("alert")).toHaveTextContent("内容冲突");
    expect(screen.getByLabelText("名称")).toHaveValue("修改版");
    expect(save.mock.calls[0][1]?.revision).toBe(3);
    expect(save.mock.calls[0][0].item.bullets).toHaveLength(1);
    expect(entry.item.title[0].text).toBe("实习项目");
    expect(entry.item.bullets).toHaveLength(2);
    expect(close).not.toHaveBeenCalled();
  });

  it("defaults to a JSON export without contact information", async () => {
    const download = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn();
    render(<ExportDialog language="en" onClose={close} onExport={download} />);
    fireEvent.click(screen.getByText("下载 JSON"));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(download).toHaveBeenCalledWith("json", false, "en");
  });
});
