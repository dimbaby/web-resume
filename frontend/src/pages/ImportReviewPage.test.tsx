import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { useDOMRequest } from "../test/router";
import type { ResumeDocument } from "../types";
import { ImportReviewPage } from "./ImportReviewPage";

const apiMock = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("../api", () => ({ api: apiMock }));

const document: ResumeDocument = {
  id: "resume-1",
  revision: 0,
  title: "导入版本",
  language: "zh",
  profile: {
    name: "林安",
    email: "lin.an@example.com",
    phone: "13800000000",
    photo_url: "",
  },
  appearance: {
    template: "reference",
    bullet_style: "triangle",
    density: {
      preset: "standard",
      page_margin_vertical_mm: 19,
      page_margin_horizontal_mm: 19,
      font_size_pt: 10.9,
      item_title_font_size_pt: 12,
      line_height: 1.52,
      paragraph_spacing_percent: 100,
      name_contact_gap_mm: 7,
    },
  },
  sections: [
    { id: "project", kind: "project", title: "项目经历", items: [] },
    {
      id: "unresolved",
      kind: "unresolved",
      title: "待确认内容",
      items: [
        {
          id: "item-1",
          title: [],
          subtitle: [],
          title_style: { bold: true, italic: false },
          subtitle_style: { bold: false, italic: true },
          date: "",
          bullets: [{ id: "bullet-1", content: [{ text: "未归类项目说明" }] }],
        },
      ],
    },
  ],
  warnings: ["有 1 段内容无法可靠归类。"],
  source: { filename: "sample.md", format: "md" },
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
  deleted_at: null,
};

function renderPage() {
  const router = createMemoryRouter([
    { path: "/import/:id", element: <ImportReviewPage /> },
    { path: "/edit/:id", element: <div>详细编辑页</div> },
    { path: "/", element: <div>版本库首页</div> },
  ], { initialEntries: ["/", "/import/resume-1"] });
  render(<RouterProvider router={router} />);
  return router;
}

describe("ImportReviewPage", () => {
  beforeEach(() => {
    useDOMRequest();
    vi.clearAllMocks();
    apiMock.get.mockResolvedValue(structuredClone(document));
    apiMock.save.mockImplementation(async (value: ResumeDocument) => ({
      ...value,
      revision: value.revision + 1,
    }));
    apiMock.remove.mockResolvedValue(undefined);
  });

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it("makes a language correction explicit only when confirming the import", async () => {
    renderPage();
    fireEvent.change(await screen.findByLabelText("简历语言"), { target: { value: "en" } });
    expect(screen.getByText(/不翻译正文/)).toBeVisible();
    fireEvent.click(screen.getByText("确认并进入编辑"));
    await screen.findByText("详细编辑页");
    expect(apiMock.save).toHaveBeenCalledWith(expect.objectContaining({ language: "en" }), { confirmImport: true });
  });

  it("preserves an edited bullet and its siblings when moving into an excluded module", async () => {
    const source = structuredClone(document);
    const moved = source.sections[1].items[0];
    source.sections[0].items.push({ ...moved, id: "do-not-restore", title: [{ text: "不需要的项目" }] });
    moved.bullets.push({ id: "second", content: [{ text: "待修改" }] });
    apiMock.get.mockResolvedValueOnce(source);
    renderPage();
    fireEvent.click(await screen.findByLabelText("保留模块：项目经历"));
    fireEvent.change(screen.getByLabelText("待确认要点 2"), { target: { value: "保留 **强调**" } });
    fireEvent.change(screen.getByLabelText("目标模块"), { target: { value: "project" } });
    fireEvent.click(screen.getByText("移入模块"));
    expect(screen.getByText("1 个模块 · 1 段经历 · 2 条要点")).toBeInTheDocument();
    fireEvent.click(screen.getByText("确认并进入编辑"));
    await screen.findByText("详细编辑页");
    expect(apiMock.save.mock.calls[0][0].sections).toMatchObject([{
      id: "project", items: [{ id: moved.id, bullets: [
        moved.bullets[0], { id: "second", content: [{ text: "保留 " }, { bold: true, text: "强调" }] },
      ] }],
    }]);
  });

  it("asks before losing a pending selection on back or toolbar navigation", async () => {
    const router = renderPage();
    fireEvent.click(await screen.findByLabelText("保留模块：待确认内容"));
    await act(async () => { await router.navigate(-1); });
    expect(screen.getByRole("alertdialog")).toHaveTextContent("校正和勾选尚未保存");
    fireEvent.click(screen.getByText("取消"));
    expect(screen.getByLabelText("保留模块：待确认内容")).not.toBeChecked();
    fireEvent.click(screen.getByLabelText("返回版本库"));
    fireEvent.click(screen.getByText("放弃校正并离开"));
    await screen.findByText("版本库首页");
    expect(apiMock.save).not.toHaveBeenCalled();
    expect(apiMock.remove).not.toHaveBeenCalled();
  });

  it("edits and moves unresolved content before confirmation", async () => {
    renderPage();
    const textarea = await screen.findByRole("textbox", { name: "待确认内容" });
    fireEvent.change(textarea, {
      target: { value: "已校正的 **项目说明**" },
    });
    expect(screen.getByRole("combobox", { name: "简历语言" })).toHaveValue("zh");
    fireEvent.change(screen.getByRole("combobox", { name: "简历语言" }), {
      target: { value: "en" },
    });
    fireEvent.change(screen.getByRole("combobox", { name: "目标模块" }), {
      target: { value: "project" },
    });
    fireEvent.click(screen.getByRole("button", { name: "移入模块" }));
    fireEvent.click(screen.getByRole("button", { name: "确认并进入编辑" }));

    await waitFor(() => expect(apiMock.save).toHaveBeenCalledOnce());
    const saved = apiMock.save.mock.calls[0][0] as ResumeDocument;
    expect(saved.language).toBe("en");
    expect(saved.warnings).toEqual([]);
    expect(saved.sections.some((section) => section.kind === "unresolved")).toBe(false);
    expect(saved.sections[0].items[0].bullets[0].content).toEqual([
      { text: "已校正的 ", bold: false, italic: false },
      { text: "项目说明", bold: true, italic: false },
    ]);
    expect(await screen.findByText("详细编辑页")).toBeInTheDocument();
  });

  it("moves an abandoned import to the recycle bin", async () => {
    renderPage();
    await screen.findByRole("heading", { name: "核对导入结果" });
    fireEvent.click(screen.getByRole("button", { name: "放弃本次导入" }));
    fireEvent.click(screen.getByRole("button", { name: "移入回收站" }));

    await waitFor(() => expect(apiMock.remove).toHaveBeenCalledWith("resume-1", 0));
    expect(await screen.findByText("版本库首页")).toBeInTheDocument();
  });

  it("saves only selected modules, experiences, and bullets", async () => {
    const source = structuredClone(document);
    const item = source.sections[1].items[0];
    source.sections[0].items = [
      {
        ...item,
        id: "project-one",
        title: [{ text: "第一段经历" }],
        bullets: [
          { id: "keep", content: [{ text: "保留的要点" }] },
          { id: "skip", content: [{ text: "不选的要点" }] },
        ],
      },
      { ...item, id: "project-two", title: [{ text: "第二段经历" }], bullets: [] },
    ];
    apiMock.get.mockResolvedValueOnce(source);
    renderPage();
    const selection = await screen.findByRole("region", { name: "选择本版内容" });
    const controls = within(selection);
    fireEvent.click(controls.getByRole("button", { name: /项目经历/ }));
    fireEvent.click(controls.getByRole("button", { name: /第一段经历/ }));
    fireEvent.click(controls.getByRole("checkbox", { name: "不选的要点" }));
    fireEvent.click(controls.getByRole("checkbox", { name: "保留经历：第二段经历" }));
    fireEvent.click(controls.getByRole("checkbox", { name: "保留模块：待确认内容" }));

    expect(controls.getByRole("checkbox", { name: "保留模块：项目经历" })).toBePartiallyChecked();
    expect(screen.getByText("1 个模块 · 1 段经历 · 1 条要点")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "确认并进入编辑" }));
    await screen.findByText("详细编辑页");
    const saved = apiMock.save.mock.calls[0][0] as ResumeDocument;
    expect(saved.sections).toEqual([
      { ...source.sections[0], items: [{ ...source.sections[0].items[0], bullets: [source.sections[0].items[0].bullets[0]] }] },
    ]);
  });

  it("lets users find points without changing hidden selections or expanded state", async () => {
    const source = structuredClone(document);
    source.sections[1].items[0].bullets.push({ id: "p2", content: [{ text: "检索 C++" }] });
    apiMock.get.mockResolvedValueOnce(source);
    renderPage();
    const controls = within(await screen.findByRole("region", { name: "选择本版内容" }));
    const search = controls.getByLabelText("查找导入内容");
    fireEvent.change(search, { target: { value: "C++" } });
    expect(controls.queryByText("清空选择")).not.toBeInTheDocument();
    expect(controls.queryByLabelText("未归类项目说明")).not.toBeInTheDocument();
    fireEvent.click(controls.getByLabelText("检索 C++"));
    fireEvent.keyDown(search, { key: "Escape" });
    expect(controls.queryByLabelText("检索 C++")).not.toBeInTheDocument();
    fireEvent.click(controls.getByRole("button", { name: /待确认内容/ }));
    fireEvent.click(controls.getByRole("button", { name: /未归类项目说明/ }));
    expect(controls.getByLabelText("检索 C++")).not.toBeChecked();
    expect(controls.getByLabelText("未归类项目说明")).toBeChecked();
  });
});
