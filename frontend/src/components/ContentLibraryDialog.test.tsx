import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { api, ApiError } from "../api";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LibraryEntry,
  ResumeDocument,
  ResumeItem,
  ResumeLanguage,
  SectionKind,
} from "../types";
import { ContentLibraryDialog } from "./ContentLibraryDialog";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const currentItem: ResumeItem = {
  id: "current-item",
  title: [{ text: "当前项目" }],
  subtitle: [{ text: "当前角色" }],
  title_style: { bold: true, italic: false },
  subtitle_style: { bold: false, italic: true },
  date: "2026",
  bullets: [{ id: "current-bullet", content: [{ text: "已经存在的要点" }] }],
};

const document: ResumeDocument = {
  id: "resume-1",
  revision: 1,
  title: "当前简历",
  language: "zh",
  profile: { name: "测试用户", email: "", phone: "", photo_url: "" },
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
    { id: "project-section", kind: "project", title: "项目经历", items: [currentItem] },
  ],
  warnings: [],
  source: { filename: "current.md", format: "md" },
  created_at: "2026-07-17T00:00:00Z",
  updated_at: "2026-07-17T00:00:00Z",
};

function makeItem(
  id: string,
  title: string,
  bullets: Array<{ id: string; text: string }>,
): ResumeItem {
  return {
    id,
    title: [{ text: title }],
    subtitle: [{ text: "C# / .NET  中文平台" }],
    title_style: { bold: true, italic: false },
    subtitle_style: { bold: false, italic: false },
    date: "2025",
    bullets: bullets.map((bullet) => ({
      id: bullet.id,
      content: [{ text: bullet.text }],
    })),
  };
}

function makeEntry(
  id: string,
  kind: SectionKind,
  sectionTitle: string,
  item: ResumeItem,
  language: ResumeLanguage = "zh",
): LibraryEntry {
  return {
    id,
    language,
    section_kind: kind,
    section_title: sectionTitle,
    item,
    source_resume_id: `source-${id}`,
    source_resume_title: "完整简历",
    source_filename: "resume.md",
    created_at: "2026-07-17T00:00:00Z",
    updated_at: "2026-07-17T00:00:00Z",
  };
}

const technicalEntry = makeEntry(
  "technical-entry",
  "project",
  "项目经历",
  makeItem("technical-item", "C++ 引擎", [
    { id: "technical-bullet", text: "支持 C++、C#、.NET 与中文  连续空格" },
  ]),
);

const educationEntry = makeEntry(
  "education-entry",
  "education",
  "教育经历",
  makeItem("education-item", "示例大学", [{ id: "course", text: "核心课程" }]),
);

function renderItemDialog(
  entries: LibraryEntry[] = [technicalEntry, educationEntry],
  overrides: Partial<React.ComponentProps<typeof ContentLibraryDialog>> = {},
) {
  const props: React.ComponentProps<typeof ContentLibraryDialog> = {
    document,
    entries,
    target: { mode: "item", sectionId: "project-section" },
    loading: false,
    error: "",
    notice: "",
    onClose: vi.fn(),
    onRetry: vi.fn(),
    onSourceModeChange: vi.fn(),
    onAddItem: vi.fn(),
    onAddBullet: vi.fn(),
    onAddBullets: vi.fn(),
    ...overrides,
  };
  render(<ContentLibraryDialog {...props} />);
  return props;
}

describe("ContentLibraryDialog search and filters", () => {
  it("shows the current language by default and can reveal other languages", () => {
    const englishEntry = makeEntry(
      "english-entry",
      "project",
      "Projects",
      makeItem("english-item", "English Project", [
        { id: "english-bullet", text: "Built a forecasting pipeline" },
      ]),
      "en",
    );
    renderItemDialog([technicalEntry, englishEntry]);

    expect(screen.getByRole("heading", { name: "C++ 引擎" })).toBeInTheDocument();
    expect(
      screen.queryByRole("heading", { name: "English Project" }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("checkbox", { name: "显示其他语言内容" }));

    expect(screen.getByRole("heading", { name: "English Project" })).toBeInTheDocument();
    expect(
      screen.getByText("English", { selector: ".resume-language-badge" }),
    ).toBeInTheDocument();
  });

  it("searches C++, C#, .NET, Chinese, and consecutive spaces as literal text", () => {
    renderItemDialog();
    const search = screen.getByRole("textbox", { name: "搜索个人内容库" });

    for (const query of ["C++", "C#", ".NET", "中文", "中文  连续空格"]) {
      fireEvent.change(search, { target: { value: query } });
      expect(screen.getByRole("heading", { name: "C++ 引擎" })).toBeInTheDocument();
    }

    fireEvent.change(search, { target: { value: "中文 连续空格" } });
    expect(screen.queryByRole("heading", { name: "C++ 引擎" })).not.toBeInTheDocument();
    expect(screen.getByText("没有符合条件的内容")).toBeInTheDocument();
  });

  it("defaults to the destination module and lets the user switch module filters", () => {
    renderItemDialog();

    expect(screen.queryByRole("group", { name: "选择内容来源" })).not.toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: "选择简历版本" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "筛选内容库模块" })).toHaveValue("project");
    expect(screen.getByRole("heading", { name: "C++ 引擎" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "示例大学" })).not.toBeInTheDocument();

    fireEvent.change(screen.getByRole("combobox", { name: "筛选内容库模块" }), {
      target: { value: "education" },
    });
    expect(screen.getByRole("heading", { name: "示例大学" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "C++ 引擎" })).not.toBeInTheDocument();
  });
});

describe("ContentLibraryDialog actions", () => {
  it("folds bullets after the first five and allows adding a revealed bullet", () => {
    const bulletTexts = Array.from({ length: 7 }, (_, index) => ({
      id: `detail-${index + 1}`,
      text: `经历要点 ${index + 1}`,
    }));
    const entry = makeEntry("long-entry", "project", "项目经历", makeItem("long-item", "长经历", bulletTexts));
    const { onAddBullet } = renderItemDialog([entry], {
      target: { mode: "bullet", sectionId: "project-section", itemId: "current-item" },
    });
    expect(screen.getAllByRole("button", { name: /添加要点：经历要点/ })).toHaveLength(5);
    const disclosure = screen.getByRole("button", { name: "展开其余 2 条" });
    expect(disclosure).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(disclosure);
    expect(screen.getAllByRole("button", { name: /添加要点：经历要点/ })).toHaveLength(7);
    fireEvent.click(screen.getByRole("button", { name: "添加要点：经历要点 7" }));
    expect(onAddBullet).toHaveBeenCalledWith(entry, entry.item.bullets[6]);
    fireEvent.click(screen.getByRole("button", { name: "收起其余要点" }));
    expect(screen.getAllByRole("button", { name: /添加要点：经历要点/ })).toHaveLength(5);
  });

  it("disables exact duplicate items and calls the add, close, and retry callbacks", () => {
    const duplicateEntry = makeEntry(
      "duplicate-entry",
      "project",
      "项目经历",
      { ...currentItem, id: "library-copy", bullets: [{ ...currentItem.bullets[0], id: "copy" }] },
    );
    const props = renderItemDialog([technicalEntry, duplicateEntry], {
      error: "读取失败",
    });

    expect(screen.getByRole("button", { name: "添加条目：当前项目" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "添加条目：C++ 引擎" }));
    expect(props.onAddItem).toHaveBeenCalledOnce();
    expect(props.onAddItem).toHaveBeenCalledWith(technicalEntry);

    fireEvent.click(screen.getByRole("button", { name: "关闭内容选择" }));
    fireEvent.click(screen.getByRole("button", { name: "重试" }));
    expect(props.onClose).toHaveBeenCalledOnce();
    expect(props.onRetry).toHaveBeenCalledOnce();
  });

  it("disables an existing bullet and calls onAddBullet with the selected source", () => {
    const entry = makeEntry(
      "bullet-entry",
      "project",
      "项目经历",
      makeItem("bullet-item", "历史项目", [
        { id: "duplicate-bullet", text: "已经存在的要点" },
        { id: "new-bullet", text: "可补回的 C++  要点" },
      ]),
    );
    const onAddBullet = vi.fn();
    const onSourceModeChange = vi.fn();
    render(
      <ContentLibraryDialog
        document={document}
        entries={[entry]}
        target={{ mode: "bullet", sectionId: "project-section", itemId: "current-item" }}
        loading={false}
        error=""
        notice=""
        onClose={vi.fn()}
        onRetry={vi.fn()}
        onSourceModeChange={onSourceModeChange}
        onAddItem={vi.fn()}
        onAddBullet={onAddBullet}
        onAddBullets={vi.fn()}
      />,
    );

    const card = screen.getByRole("heading", { name: "历史项目" }).closest("article");
    expect(card).not.toBeNull();
    expect(
      within(card as HTMLElement).getByRole("button", { name: "添加要点：已经存在的要点" }),
    ).toBeDisabled();

    const addButton = within(card as HTMLElement)
      .getAllByRole("button")
      .find((button) => button.getAttribute("aria-label")?.includes("可补回"));
    expect(addButton).toHaveAttribute("aria-label", "添加要点：可补回的 C++  要点");
    fireEvent.click(addButton as HTMLButtonElement);
    expect(onAddBullet).toHaveBeenCalledOnce();
    expect(onAddBullet).toHaveBeenCalledWith(entry, entry.item.bullets[1]);

    expect(screen.getByRole("button", { name: "个人内容库" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "其他简历版本" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    fireEvent.click(screen.getByRole("button", { name: "其他简历版本" }));
    expect(onSourceModeChange).toHaveBeenCalledOnce();
    expect(onSourceModeChange).toHaveBeenCalledWith("versions");
  });

  it("browses a selected resume version separately from the personal library", async () => {
    const versionItem = makeItem("version-item", "版本专属项目", [
      { id: "version-bullet", text: "来自另一份简历的要点" },
    ]);
    const versionDocument: ResumeDocument = {
      ...document,
      id: "resume-2",
      title: "算法岗位版",
      source: { filename: "algorithm.md", format: "md" },
      sections: [
        {
          id: "version-projects",
          kind: "project",
          title: "项目经历",
          items: [versionItem],
        },
      ],
    };
    vi.spyOn(api, "get").mockResolvedValue(versionDocument);
    const props = renderItemDialog([technicalEntry], {
      versions: [versionDocument],
      sourceMode: "versions",
    });

    expect(screen.getByRole("heading", { name: "其他简历版本" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "选择简历版本" })).toHaveValue(
      "resume-2",
    );
    expect(await screen.findByRole("heading", { name: "版本专属项目" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "C++ 引擎" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "添加条目：版本专属项目" }));
    expect(props.onAddItem).toHaveBeenCalledOnce();
    expect(props.onAddItem).toHaveBeenCalledWith(
      expect.objectContaining({
        source_resume_id: "resume-2",
        source_resume_title: "算法岗位版",
        item: versionItem,
      }),
    );

    expect(screen.queryByRole("group", { name: "选择内容来源" })).not.toBeInTheDocument();
  });

  it("hides other-language resume versions until explicitly requested", async () => {
    const englishVersion: ResumeDocument = {
      ...structuredClone(document),
      id: "english-version",
      title: "English Version",
      language: "en",
      source: { filename: "resume-en.md", format: "md" },
    };
    const get = vi.spyOn(api, "get").mockResolvedValue(englishVersion);
    renderItemDialog([], {
      versions: [englishVersion],
      sourceMode: "versions",
    });

    expect(screen.getByText("没有其他中文简历版本")).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole("checkbox", { name: "显示其他语言内容" })); });
    expect(get).toHaveBeenCalledOnce();

    expect(screen.getByRole("combobox", { name: "选择简历版本" })).toHaveValue(
      "english-version",
    );
    expect(
      screen.getByRole("option", { name: "[English] English Version" }),
    ).toBeInTheDocument();
  });

  it("loads only the selected snapshot and ignores a late result after switching", async () => {
    const first = { ...document, id: "first", title: "版本一" };
    const second = { ...document, id: "second", title: "版本二", revision: 0, sections: [
      { ...document.sections[0], items: [technicalEntry.item] },
    ] };
    const third = { ...document, id: "third", title: "版本三" };
    let resolve!: (doc: ResumeDocument) => void;
    const get = vi.spyOn(api, "get").mockImplementationOnce(() => new Promise(done => { resolve = done; }))
      .mockResolvedValueOnce(second).mockRejectedValueOnce(new ApiError("冲突", 409));
    const props = renderItemDialog([], { versions: [document, first, second, third], sourceMode: "versions" });
    expect(get).toHaveBeenCalledOnce();
    expect(get.mock.calls[0][0]).toBe("first");
    const picker = screen.getByLabelText("选择简历版本");
    fireEvent.change(picker, { target: { value: "second" } });
    expect(get.mock.calls[0][1]?.signal.aborted).toBe(true);
    expect(get).toHaveBeenCalledTimes(2);
    expect(get.mock.calls[1][1]?.revision).toBe(0);
    await screen.findByRole("heading", { name: "C++ 引擎" });
    await act(async () => resolve(first));
    expect(screen.getByRole("heading", { name: "C++ 引擎" })).toBeVisible();
    fireEvent.change(picker, { target: { value: "third" } });
    expect(await screen.findByRole("alert")).toHaveTextContent("所选版本已被修改");
    expect(screen.queryByRole("heading", { name: "C++ 引擎" })).toBeNull();
    fireEvent.click(screen.getByText("重试"));
    expect(props.onRetry).toHaveBeenCalledOnce();
  });
});

describe("choosing from long entries", () => {
  const source = makeEntry("long", "project", "项目经历", makeItem("source", "当前项目", [
    { id: "existing", text: "已经存在的要点" },
    ...Array.from({ length: 31 }, (_, i) => ({ id: String(i), text: "分析 " + i })),
    { id: "last", text: "权限管理" },
  ]));
  const target = { mode: "bullet", sectionId: "project-section", itemId: "current-item" } as const;

  it("reveals literal matches beyond the first five, retaining choices across searches", () => {
    const onAddBullets = vi.fn();
    renderItemDialog([source], { target, onAddBullets });
    fireEvent.click(screen.getByLabelText("仅看可添加"));
    expect(screen.queryByText("已经存在的要点")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("选择要点：分析 1"));
    const input = screen.getByLabelText("搜索个人内容库");
    fireEvent.change(input, { target: { value: "权限管理" } });
    expect(screen.getByText("权限管理", { selector: "mark" })).toBeInTheDocument();
    expect(screen.getByText("33")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("选择要点：权限管理"));
    fireEvent.click(screen.getByText("已选 2 条"));
    expect(screen.getByRole("list", { name: "待加入要点" })).toHaveTextContent("分析 1权限管理");
    fireEvent.click(screen.getByText("加入所选 2 条"));
    expect(onAddBullets).toHaveBeenCalledWith([source.item.bullets[2], source.item.bullets[32]]);
    expect(screen.queryByText("已选 2 条")).not.toBeInTheDocument();
  });

  it("can copy only chosen points in source order or return to the complete entry", () => {
    const { onAddItem } = renderItemDialog([source]);
    fireEvent.click(screen.getByText("展开其余 28 条"));
    fireEvent.click(screen.getByLabelText("选择要点：权限管理"));
    fireEvent.click(screen.getByLabelText("选择要点：分析 0"));
    const add = screen.getByRole("button", { name: "添加条目：当前项目" });
    fireEvent.click(add);
    expect(onAddItem).toHaveBeenCalledWith({
      ...source,
      item: { ...source.item, bullets: [source.item.bullets[1], source.item.bullets[32]] },
    });
    expect(source.item.bullets).toHaveLength(33);
    fireEvent.click(screen.getByText("恢复完整条目"));
    fireEvent.click(add);
    expect(onAddItem).toHaveBeenLastCalledWith(source);
  });
});
