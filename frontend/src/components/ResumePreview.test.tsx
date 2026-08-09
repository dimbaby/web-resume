import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ResumeDocument } from "../types";
import { ResumePreview } from "./ResumePreview";

const document: ResumeDocument = {
  id: "resume-1",
  revision: 1,
  title: "测试简历",
  language: "zh",
  profile: {
    name: "张三",
    email: "test@example.com",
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
    {
      id: "section-1",
      kind: "education",
      title: "教育经历",
      items: [
        {
          id: "item-1",
          title: [{ text: "示例大学", bold: true }],
          subtitle: [],
          title_style: { bold: true, italic: false },
          subtitle_style: { bold: false, italic: true },
          date: "2022.09 - 2026.06",
          bullets: [{ id: "bullet-1", content: [{ text: "专业：统计学" }] }],
        },
      ],
    },
  ],
  warnings: [],
  source: { filename: "resume.md", format: "md" },
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

describe("ResumePreview", () => {
  it("renders profile and structured sections", () => {
    render(<ResumePreview document={document} />);
    expect(screen.getByText("张三")).toBeInTheDocument();
    expect(screen.getByText("教育经历")).toBeInTheDocument();
    expect(screen.getByText("示例大学")).toBeInTheDocument();
    expect(screen.getByText("2022.09 - 2026.06")).toBeInTheDocument();
    expect(screen.getByText("专业：统计学")).toBeInTheDocument();
    expect(screen.getByRole("banner")).not.toHaveClass("has-photo");
  });

  it("uses the fixed default crop and reserves header space only when a photo exists", () => {
    const { container } = render(
      <ResumePreview
        document={{
          ...document,
          profile: { ...document.profile, photo_url: "/api/assets/photo.png" },
        }}
      />,
    );
    expect(container.querySelector(".resume-header")).toHaveClass("has-photo");
    expect(container.querySelector('img[alt="证件照"]')).not.toHaveAttribute("style");
  });

  it("can render a resume without bullet symbols", () => {
    const { container } = render(
      <ResumePreview
        document={{
          ...document,
          appearance: { ...document.appearance, bullet_style: "none" },
        }}
      />,
    );
    expect(container.querySelector(".resume-content")).toHaveClass("resume-bullet-none");
  });

  it("applies density values to the shared print DOM", () => {
    const { container } = render(
      <ResumePreview
        document={{
          ...document,
          appearance: {
            ...document.appearance,
            density: {
              preset: "dense",
              page_margin_vertical_mm: 13,
              page_margin_horizontal_mm: 14,
              font_size_pt: 9.8,
              item_title_font_size_pt: 11.1,
              line_height: 1.3,
              paragraph_spacing_percent: 60,
              name_contact_gap_mm: 3,
            },
          },
        }}
      />,
    );
    const article = container.querySelector<HTMLElement>(".resume-content");
    expect(article).toHaveClass("resume-density-dense");
    expect(article?.style.getPropertyValue("--resume-font-size")).toBe("9.8pt");
    expect(article?.style.getPropertyValue("--resume-line-height")).toBe("1.3");
    expect(article?.style.getPropertyValue("--resume-section-gap")).toBe("1.38mm");
  });

  it("marks CJK glyphs for controlled oblique styling in an italic subtitle", () => {
    const { container } = render(
      <ResumePreview
        document={{
          ...document,
          sections: [
            {
              ...document.sections[0],
              items: [
                {
                  ...document.sections[0].items[0],
                  subtitle: [
                    { text: "京东物流 ｜ Submitted to AAAI 2027", italic: true },
                  ],
                },
              ],
            },
          ],
        }}
      />,
    );

    const subtitle = container.querySelector(".resume-item-subtitle");
    const cjkText = [...container.querySelectorAll(".resume-cjk-text")]
      .map((element) => element.textContent)
      .join("");

    expect(subtitle).toHaveClass("resume-text-italic");
    expect(cjkText).toContain("京东物流");
    expect(cjkText).toContain("｜");
    expect(subtitle).toHaveTextContent("京东物流 ｜ Submitted to AAAI 2027");
  });

  it("uses non-breaking continuation spaces so Paged.js preserves spacing", () => {
    const { container } = render(
      <ResumePreview
        document={{
          ...document,
          sections: [
            {
              ...document.sections[0],
              items: [
                {
                  ...document.sections[0].items[0],
                  bullets: [
                    {
                      id: "spacing",
                      content: [{ text: "核心  模型   结果" }],
                    },
                  ],
                },
              ],
            },
          ],
        }}
      />,
    );

    expect(container.querySelector(".resume-bullet")?.textContent).toContain(
      "核心 \u00a0模型 \u00a0\u00a0结果",
    );
  });

  it("uses English typography hooks and contact labels for English resumes", () => {
    const { container } = render(
      <ResumePreview
        document={{
          ...document,
          language: "en",
          profile: {
            ...document.profile,
            name: "Lin An",
          },
        }}
      />,
    );

    const article = container.querySelector(".resume-content");
    expect(article).toHaveClass("resume-language-en");
    expect(article).toHaveAttribute("lang", "en");
    expect(container).toHaveTextContent("Email: test@example.com");
    expect(container).toHaveTextContent("Phone: 13800000000");
    expect(container).not.toHaveTextContent("邮箱：");
  });
});
