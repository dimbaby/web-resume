import { useState } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ResumeSection } from "../types";
import { SectionEditor } from "./SectionEditor";

const section: ResumeSection = {
  id: "education",
  kind: "education",
  title: "教育经历",
  items: [
    {
      id: "school",
      title: [{ text: "示例大学" }],
      subtitle: [],
      title_style: { bold: true, italic: false },
      subtitle_style: { bold: false, italic: true },
      date: "2022 - 2026",
      bullets: [],
    },
  ],
};

afterEach(cleanup);

describe("SectionEditor", () => {
  it("starts collapsed and reveals nested editing on demand", () => {
    render(
      <SectionEditor
        section={section}
        handle={<span>handle</span>}
        onChange={vi.fn()}
        onDeleteSection={vi.fn()}
        onDeleteItem={vi.fn()}
        onDeleteBullet={vi.fn()}
        onOpenItemLibrary={vi.fn()}
        onOpenBulletLibrary={vi.fn()}
        onOpenItemVersions={vi.fn()}
      />,
    );

    expect(screen.queryByDisplayValue("示例大学")).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "模块类型" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "展开模块" }));
    expect(screen.getByDisplayValue("示例大学")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "收起模块" })).toBeInTheDocument();
  });

  it("opens the library for a whole item or for bullets in the selected item", () => {
    const onOpenItemLibrary = vi.fn();
    const onOpenBulletLibrary = vi.fn();
    const onOpenItemVersions = vi.fn();
    render(
      <SectionEditor
        section={section}
        handle={<span>handle</span>}
        onChange={vi.fn()}
        onDeleteSection={vi.fn()}
        onDeleteItem={vi.fn()}
        onDeleteBullet={vi.fn()}
        onOpenItemLibrary={onOpenItemLibrary}
        onOpenBulletLibrary={onOpenBulletLibrary}
        onOpenItemVersions={onOpenItemVersions}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "展开模块" }));
    fireEvent.click(screen.getByRole("button", { name: "从库中添加条目" }));
    fireEvent.click(screen.getByRole("button", { name: "选择已有要点" }));
    fireEvent.click(screen.getByRole("button", { name: "从其他版本选择条目" }));

    expect(onOpenItemLibrary).toHaveBeenCalledOnce();
    expect(onOpenBulletLibrary).toHaveBeenCalledOnce();
    expect(onOpenBulletLibrary).toHaveBeenCalledWith("school");
    expect(onOpenItemVersions).toHaveBeenCalledOnce();
  });

  it("collapses an item into a compact row without changing resume data", () => {
    const onChange = vi.fn();
    render(
      <SectionEditor
        section={section}
        handle={<span>handle</span>}
        onChange={onChange}
        onDeleteSection={vi.fn()}
        onDeleteItem={vi.fn()}
        onDeleteBullet={vi.fn()}
        onOpenItemLibrary={vi.fn()}
        onOpenBulletLibrary={vi.fn()}
        onOpenItemVersions={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "展开模块" }));
    expect(screen.getByDisplayValue("示例大学")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "折叠条目：示例大学" }),
    ).toHaveTextContent("收起");

    fireEvent.click(
      screen.getByRole("button", { name: "折叠条目：示例大学" }),
    );

    expect(screen.queryByDisplayValue("示例大学")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "展开条目：示例大学" }),
    ).toHaveAttribute("aria-expanded", "false");
    expect(
      screen.getByRole("button", { name: "展开条目：示例大学" }),
    ).toHaveTextContent("展开");
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "展开条目：示例大学" }),
    );
    expect(screen.getByDisplayValue("示例大学")).toBeInTheDocument();
  });

  it("collapses long items and modules from their bottom actions", () => {
    const onChange = vi.fn();
    render(
      <SectionEditor
        section={section}
        handle={<span>handle</span>}
        onChange={onChange}
        onDeleteSection={vi.fn()}
        onDeleteItem={vi.fn()}
        onDeleteBullet={vi.fn()}
        onOpenItemLibrary={vi.fn()}
        onOpenBulletLibrary={vi.fn()}
        onOpenItemVersions={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "展开模块" }));
    fireEvent.click(
      screen.getByRole("button", { name: "从底部收起条目：示例大学" }),
    );
    expect(screen.queryByDisplayValue("示例大学")).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "展开条目：示例大学" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "从底部收起模块" }));
    expect(screen.queryByDisplayValue("示例大学")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "展开模块" })).toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("collapses and expands all items in a section with one action", () => {
    render(
      <SectionEditor
        section={section}
        handle={<span>handle</span>}
        onChange={vi.fn()}
        onDeleteSection={vi.fn()}
        onDeleteItem={vi.fn()}
        onDeleteBullet={vi.fn()}
        onOpenItemLibrary={vi.fn()}
        onOpenBulletLibrary={vi.fn()}
        onOpenItemVersions={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "展开模块" }));
    fireEvent.click(screen.getByRole("button", { name: "一键折叠全部" }));

    expect(screen.queryByDisplayValue("示例大学")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "展开条目：示例大学" }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "一键展开全部" }));

    expect(screen.getByDisplayValue("示例大学")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "折叠条目：示例大学" }),
    ).toBeInTheDocument();
  });

  it("toggles title formatting from compact controls beside each field label", () => {
    const onChange = vi.fn();
    render(
      <SectionEditor
        section={section}
        handle={<span>handle</span>}
        onChange={onChange}
        onDeleteSection={vi.fn()}
        onDeleteItem={vi.fn()}
        onDeleteBullet={vi.fn()}
        onOpenItemLibrary={vi.fn()}
        onOpenBulletLibrary={vi.fn()}
        onOpenItemVersions={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "展开模块" }));
    expect(screen.getByRole("button", { name: "主标题加粗" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: "主标题斜体" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByRole("button", { name: "副标题斜体" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    fireEvent.click(screen.getByRole("button", { name: "主标题加粗" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            title_style: { bold: false, italic: false },
          }),
        ],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "副标题斜体" }));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            subtitle_style: { bold: false, italic: false },
          }),
        ],
      }),
    );
  });

  it("edits inline Markdown while preserving rich spans and technical symbols", () => {
    const onChange = vi.fn();
    const markdownSection: ResumeSection = {
      ...section,
      items: [
        {
          ...section.items[0],
          bullets: [
            {
              id: "result",
              content: [
                { text: "完成 ", bold: false, italic: false },
                { text: "核心模型", bold: true, italic: false },
              ],
            },
          ],
        },
      ],
    };
    render(
      <SectionEditor
        section={markdownSection}
        handle={<span>handle</span>}
        onChange={onChange}
        onDeleteSection={vi.fn()}
        onDeleteItem={vi.fn()}
        onDeleteBullet={vi.fn()}
        onOpenItemLibrary={vi.fn()}
        onOpenBulletLibrary={vi.fn()}
        onOpenItemVersions={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "展开模块" }));
    const bulletEditor = screen.getByRole("textbox", { name: "描述要点" });
    expect(bulletEditor).toHaveValue("完成 **核心模型**");

    fireEvent.change(bulletEditor, {
      target: { value: "完成 **核心  模型**、*验证*，保留 A* 与 x_y" },
    });

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            bullets: [
              expect.objectContaining({
                content: [
                  { text: "完成 ", bold: false, italic: false },
                  { text: "核心  模型", bold: true, italic: false },
                  { text: "、", bold: false, italic: false },
                  { text: "验证", bold: false, italic: true },
                  {
                    text: "，保留 A* 与 x_y",
                    bold: false,
                    italic: false,
                  },
                ],
              }),
            ],
          }),
        ],
      }),
    );
  });

  it("keeps the typed Markdown and caret while deleting individual markers in a long bullet", () => {
    const tail = "继续保留原文和  空格。".repeat(40);
    function Editor() {
      const [value, setValue] = useState<ResumeSection>({
        ...section, items: [{ ...section.items[0], bullets: [{ id: "point", content: [] }] }],
      });
      return <SectionEditor section={value} expanded onChange={setValue}
        onDeleteSection={vi.fn()} onDeleteItem={vi.fn()} onDeleteBullet={vi.fn()}
        onOpenItemLibrary={vi.fn()} onOpenBulletLibrary={vi.fn()} onOpenItemVersions={vi.fn()} />;
    }
    render(<Editor />);
    const field = () => screen.getByLabelText<HTMLTextAreaElement>("描述要点");
    const source = (part: string) => part + "与**第二段**" + tail;
    field().focus();
    for (const [part, caret] of [
      ["**重点**", 6], ["**重点*", 5], ["**重点", 4], ["*重点", 1], ["重点", 0],
      ["*重点", 1], ["**重点", 2], ["**重点*", 5], ["**重点**", 6],
    ] as const) {
      fireEvent.change(field(), { target: { value: source(part), selectionStart: caret, selectionEnd: caret } });
      expect(field()).toHaveValue(source(part));
      expect([field().selectionStart, field().selectionEnd]).toEqual([caret, caret]);
    }
    fireEvent.change(field(), { target: { value: source("**重点*") } });
    fireEvent.click(screen.getByRole("button", { name: /折叠条目/ }));
    fireEvent.click(screen.getByRole("button", { name: /展开条目/ }));
    expect(field()).toHaveValue(source("**重点*"));
    const finder = screen.getByLabelText("定位条目或要点");
    fireEvent.change(finder, { target: { value: "第二段" } });
    fireEvent.keyDown(finder, { key: "Enter" });
    expect(field().value.slice(field().selectionStart, field().selectionEnd)).toBe("第二段");
  });

  it("finds text inside a collapsed entry and selects the match without changing its content", () => {
    const onChange = vi.fn();
    const long = { ...section, items: [{ ...section.items[0], bullets: [
      { id: "first", content: [{ text: "调研原型" }] },
      { id: "second", content: [{ text: "完成调研报告" }] },
    ] }] };
    render(<SectionEditor section={long} expanded onChange={onChange}
      onDeleteSection={vi.fn()} onDeleteItem={vi.fn()} onDeleteBullet={vi.fn()}
      onOpenItemLibrary={vi.fn()} onOpenBulletLibrary={vi.fn()} onOpenItemVersions={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "一键折叠全部" }));
    const input = screen.getByLabelText("定位条目或要点");
    fireEvent.change(input, { target: { value: "调研" } });
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(false);
    expect(screen.getByDisplayValue("调研原型")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "下一个匹配" }));
    const field = screen.getByDisplayValue("完成调研报告") as HTMLTextAreaElement;
    expect(field).toHaveFocus();
    expect([field.selectionStart, field.selectionEnd]).toEqual([2, 4]);
    fireEvent.click(screen.getByRole("button", { name: "上一个匹配" }));
    expect(screen.getByDisplayValue("调研原型")).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
  });
});
