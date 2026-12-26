from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile

import pytest

from backend.app.parsers import (
    parse_docx,
    parse_inline_markdown,
    parse_markdown,
    plain,
    split_title_date,
)
from backend.app.schemas import RichTextSpan
from backend.tests.fixtures import build_sample_docx


def _docx_with_tables_and_wrapped_text() -> bytes:
    document_xml = b"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:v="urn:schemas-microsoft-com:vml">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Selected Work</w:t></w:r>
    </w:p>
    <w:tbl>
      <w:tr>
        <w:tc>
          <w:p>
            <w:r><w:rPr><w:b/></w:rPr><w:t>API Platform</w:t></w:r>
            <w:r><w:tab/><w:t>Jan 2024 - Present</w:t></w:r>
          </w:p>
          <w:p>
            <w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>
            <w:hyperlink>
              <w:r><w:t>Built a searchable service</w:t></w:r>
            </w:hyperlink>
          </w:p>
        </w:tc>
      </w:tr>
    </w:tbl>
    <w:sdt>
      <w:sdtContent>
        <w:p>
          <w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>
          <w:sdt>
            <w:sdtContent><w:r><w:t>Validated wrapped content</w:t></w:r></w:sdtContent>
          </w:sdt>
        </w:p>
      </w:sdtContent>
    </w:sdt>
    <w:p>
      <w:r>
        <w:pict>
          <v:shape>
            <v:textbox>
              <w:txbxContent>
                <w:p><w:r><w:t>Text box note</w:t></w:r></w:p>
              </w:txbxContent>
            </v:textbox>
          </v:shape>
        </w:pict>
      </w:r>
    </w:p>
    <w:p><w:r><w:t>Technical Skills</w:t></w:r></w:p>
    <w:p>
      <w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>
      <w:r><w:t>Python</w:t></w:r>
    </w:p>
    <w:sectPr/>
  </w:body>
</w:document>
"""
    buffer = BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", document_xml)
    return buffer.getvalue()


def _docx_with_header_and_footer_content() -> bytes:
    document_xml = b"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Professional Experience</w:t></w:r></w:p>
    <w:p>
      <w:r><w:rPr><w:b/></w:rPr><w:t>Example Labs</w:t></w:r>
      <w:r><w:tab/><w:t>May 2023 - Present</w:t></w:r>
    </w:p>
    <w:p>
      <w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>
      <w:r><w:t>Built reliable services</w:t></w:r>
    </w:p>
    <w:sectPr/>
  </w:body>
</w:document>
"""
    header_xml = b"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:hdr
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <w:tbl>
    <w:tr>
      <w:tc><w:p><w:r><w:t>Alice Zhang</w:t></w:r></w:p></w:tc>
      <w:tc>
        <w:p><w:r><w:t>alice@example.com | 13800138000</w:t></w:r></w:p>
      </w:tc>
    </w:tr>
  </w:tbl>
  <w:sdt>
    <w:sdtContent>
      <w:p><w:hyperlink><w:r><w:t>github.com/alice</w:t></w:r></w:hyperlink></w:p>
    </w:sdtContent>
  </w:sdt>
  <w:p><w:r><w:drawing><a:blip r:embed="rIdHeaderImage"/></w:drawing></w:r></w:p>
</w:hdr>
"""
    footer_xml = b"""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr
  xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
  xmlns:v="urn:schemas-microsoft-com:vml">
  <w:tbl>
    <w:tr><w:tc><w:p><w:r><w:t>Portfolio note</w:t></w:r></w:p></w:tc></w:tr>
  </w:tbl>
  <w:p>
    <w:r><w:pict><v:shape><v:textbox><w:txbxContent>
      <w:p><w:r><w:t>Footer box note</w:t></w:r></w:p>
    </w:txbxContent></v:textbox></v:shape></w:pict></w:r>
  </w:p>
</w:ftr>
"""
    buffer = BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", document_xml)
        archive.writestr("word/header1.xml", header_xml)
        archive.writestr("word/footer1.xml", footer_xml)
    return buffer.getvalue()


def test_inline_markdown_preserves_technical_markers_and_real_emphasis() -> None:
    assert plain(parse_inline_markdown("model_v2_test")) == "model_v2_test"
    assert plain(parse_inline_markdown("__init__")) == "__init__"
    assert plain(parse_inline_markdown("a*b*c")) == "a*b*c"
    underscore_bold = parse_inline_markdown("__important__")
    assert plain(underscore_bold) == "important"
    assert underscore_bold[0].bold is True

    spans = parse_inline_markdown("**专业：**统计学与 *analysis* 模块")
    assert plain(spans) == "专业：统计学与 analysis 模块"
    assert spans[0].text == "专业："
    assert spans[0].bold is True
    assert next(span for span in spans if span.text == "analysis").italic is True


def test_markdown_preserves_contact_remainder_and_supports_ordered_lists() -> None:
    parsed = parse_markdown(
        """张三 | zhang@example.com | backup@example.net | 13800138000 | 上海
## Projects
**Parser Toolkit** Jan 2024 - Present
1. 保留 model_v2_test
2) 调用 __init__ 并计算 a*b*c
""".encode("utf-8")
    )

    assert parsed.profile.name == "张三"
    assert parsed.profile.email == "zhang@example.com"
    assert parsed.profile.phone == "13800138000"
    project = next(section for section in parsed.sections if section.kind == "project")
    assert project.items[0].date == "Jan 2024 - Present"
    assert [plain(bullet.content) for bullet in project.items[0].bullets] == [
        "保留 model_v2_test",
        "调用 __init__ 并计算 a*b*c",
    ]
    unresolved = next(
        section for section in parsed.sections if section.kind == "unresolved"
    )
    unresolved_text = plain(unresolved.items[0].bullets[0].content)
    assert "backup@example.net" in unresolved_text
    assert "上海" in unresolved_text


def test_formatted_phone_numbers_are_extracted_without_absorbing_extra_details():
    for raw, expected in [
        ("Phone: +1 (415) 555-0100", "+14155550100"),
        ("Mobile: +44 20 7946 0018", "+442079460018"),
        ("电话：+86 138-0000-0000", "+8613800000000"),
        ("手机：138 0000 0000", "13800000000"),
        ("Tel: (415) 555-0100", "4155550100"),
        ("+852 2123 4567", "+85221234567"),
    ]:
        parsed = parse_markdown(f"# Alex Lin\n{raw} | alex@example.org | London\n## Experience".encode())
        assert parsed.profile.phone == expected, raw
        assert parsed.profile.email == "alex@example.org"
        assert plain(parsed.sections[-1].items[0].bullets[0].content) == "London"


def test_contact_detection_leaves_dates_and_technical_identifiers_alone():
    parsed = parse_markdown(b"# Alex Lin\n2023-2025 | ID 123-456-7890 | +12.5% | lin12345678901@example.org\n## Projects")
    assert parsed.profile.phone == ""
    assert parsed.profile.email == "lin12345678901@example.org"
    assert "123-456-7890" in plain(parsed.sections[-1].items[0].bullets[0].content)


def test_markdown_profile_links_fill_missing_contacts_but_not_mail_parameters():
    parsed = parse_markdown(
        ("# Alex Lin\n[**邮箱**](mailto:alex_lin%40example.org?subject=secret&cc=hidden@example.net)"
         " | [Phone](tel:%2B44-20-7946-0018) | London\n"
         "## Projects\n- [Email](mailto:team@example.org)").encode()
    )
    assert parsed.profile.email == "alex_lin@example.org"
    assert parsed.profile.phone == "+442079460018"
    assert plain(parsed.sections[-1].items[0].bullets[0].content) == "London"
    assert plain(parsed.sections[0].items[0].bullets[0].content) == "Email"
    assert "secret" not in str(parsed) and "hidden@" not in str(parsed)


def test_markdown_visible_contact_wins_and_non_contact_links_are_untouched():
    parsed = parse_markdown(
        b"# Alex Lin | [alex@example.org](mailto:old@example.net) | [Tel](tel:020-5555-0100)\n"
        b"[Portfolio](https://example.org/?to=other@example.org)\n## Projects"
    )
    assert parsed.profile.email == "alex@example.org"
    assert parsed.profile.phone == "02055550100"
    assert plain(parsed.sections[-1].items[0].bullets[0].content) == "Portfolio"


def test_mail_link_with_literal_underscores_does_not_expose_raw_markdown():
    parsed = parse_markdown(
        b"# Alex Lin\nEmail: [Mail](mailto:a__b@example.org?subject=private)\n## Projects\n"
        b"- [__init__](https://example.org/path?token=private)"
    )
    assert parsed.profile.email == "a__b@example.org"
    assert len(parsed.sections) == 1
    assert plain(parsed.sections[0].items[0].bullets[0].content) == "__init__"
    assert "private" not in str(parsed)
    spans = parse_inline_markdown("**专业：**统计学与 [analysis](https://example.org) 模块")
    assert plain(spans) == "专业：统计学与 analysis 模块" and spans[0].bold


def test_markdown_keeps_year_ending_italic_line_as_item_subtitle() -> None:
    parsed = parse_markdown(
        """# 林然
## 项目经历
**DEC-Graph RAG：多跳问答图检索与差异化证据压缩** 2026.04-2026.08
*京东物流 ｜ Submitted to AAAI 2027*
- 完成多跳问答图检索
- 实现差异化证据压缩
""".encode("utf-8")
    )

    project = next(section for section in parsed.sections if section.kind == "project")

    assert len(project.items) == 1
    assert plain(project.items[0].title) == "DEC-Graph RAG：多跳问答图检索与差异化证据压缩"
    assert project.items[0].date == "2026.04-2026.08"
    assert plain(project.items[0].subtitle) == "京东物流 ｜ Submitted to AAAI 2027"
    assert [plain(bullet.content) for bullet in project.items[0].bullets] == [
        "完成多跳问答图检索",
        "实现差异化证据压缩",
    ]


def test_split_title_date_preserves_title_span_formatting() -> None:
    spans = [
        RichTextSpan(text="API", bold=True),
        RichTextSpan(text=" Platform", italic=True),
        RichTextSpan(text="\tMay 2023 - Dec 2024"),
    ]

    title, date = split_title_date(spans)

    assert date == "May 2023 - Dec 2024"
    assert [(span.text, span.bold, span.italic) for span in title] == [
        ("API", True, False),
        (" Platform", False, True),
    ]


def test_markdown_recognizes_nested_experience_headings_and_keeps_title_years() -> None:
    parsed = parse_markdown(
        """## 项目经历
### Example Conference 2027
*研究团队 · Submitted to Example 2027*
- 保留正文
**指标：** 贡献详情
### 数据平台 | 2024年8月～2025年2月 ###
2025 年上线
- 实现数据校验
### 技能
- Python
""".encode()
    )
    project, skills = parsed.sections
    assert project.title == "项目经历"
    assert skills.kind == "skills"
    first, second = project.items
    assert (plain(first.title), first.date) == ("Example Conference 2027", "")
    assert plain(first.subtitle) == "研究团队 · Submitted to Example 2027"
    assert [plain(bullet.content) for bullet in first.bullets] == ["保留正文", "指标： 贡献详情"]
    assert (plain(second.title), second.date) == ("数据平台", "2024年8月～2025年2月")


def test_docx_preserves_year_ending_italic_subtitle_and_undated_bold_title() -> None:
    xml = """<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
      <w:body>
        <w:p><w:r><w:t>项目经历</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>数据平台</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:i/></w:rPr><w:t>研究团队 · Submitted to Example 2027</w:t></w:r></w:p>
        <w:p><w:r><w:t>实现数据校验</w:t></w:r></w:p>
        <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>预测工具</w:t></w:r></w:p>
        <w:p><w:r><w:t>验证模型性能</w:t></w:r></w:p>
      </w:body></w:document>"""
    buffer = BytesIO()
    with ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", xml)

    first, second = parse_docx(buffer.getvalue()).sections[0].items
    assert (plain(first.title), first.date) == ("数据平台", "")
    assert plain(first.subtitle) == "研究团队 · Submitted to Example 2027"
    assert plain(first.bullets[0].content) == "实现数据校验"
    assert plain(second.title) == "预测工具"


def _document_with_photo(relationships: bytes) -> bytes:
    with ZipFile(BytesIO(build_sample_docx())) as source:
        document = source.read("word/document.xml")
    output = BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.writestr("word/document.xml", document)
        archive.writestr("word/_rels/document.xml.rels", relationships)
        archive.writestr("word/media/photo.png", b"photo")
    return output.getvalue()


def test_embedded_photo_can_use_a_package_absolute_media_path():
    parsed = parse_docx(_document_with_photo(
        b'<Relationships><Relationship Id="rIdPhoto" Target="/word/media/photo.png"/></Relationships>'
    ))
    assert parsed.photo_bytes == b"photo"
    assert parsed.photo_extension == "png"


def test_docx_read_limit_applies_before_decompressing_xml(monkeypatch):
    monkeypatch.setattr("backend.app.parsers.MAX_DOCX_TEXT_BYTES", 256)
    with pytest.raises(ValueError, match="解压后过大"):
        parse_docx(build_sample_docx())


@pytest.mark.parametrize("relationships", [
    b"<Relationships><Relationship",
    b'<Relationships><Relationship Id="rIdPhoto" TargetMode="External" Target="media/photo.png"/></Relationships>',
])
def test_bad_photo_relationship_does_not_hide_the_resume(relationships):
    parsed = parse_docx(_document_with_photo(relationships))
    assert parsed.photo_bytes is None
    assert parsed.profile.name == "林安"
    assert len(parsed.sections) == 5
    assert any("照片" in w for w in parsed.warnings)


def test_docx_reads_tables_wrappers_and_preserves_textbox_content() -> None:
    parsed = parse_docx(_docx_with_tables_and_wrapped_text())

    assert [(section.title, section.kind) for section in parsed.sections] == [
        ("Selected Work", "custom"),
        ("Technical Skills", "skills"),
        ("待确认内容", "unresolved"),
    ]
    selected_work = parsed.sections[0]
    assert plain(selected_work.items[0].title) == "API Platform"
    assert selected_work.items[0].title[0].bold is True
    assert selected_work.items[0].date == "Jan 2024 - Present"
    assert [plain(bullet.content) for bullet in selected_work.items[0].bullets] == [
        "Built a searchable service",
        "Validated wrapped content",
    ]
    unresolved = parsed.sections[-1]
    assert plain(unresolved.items[0].bullets[0].content) == "Text box note"
    assert any("文本框内容" in warning for warning in parsed.warnings)


def test_docx_preserves_visible_header_and_footer_content() -> None:
    parsed = parse_docx(_docx_with_header_and_footer_content())

    assert parsed.profile.name == "Alice Zhang"
    assert parsed.profile.email == "alice@example.com"
    assert parsed.profile.phone == "13800138000"
    experience = next(
        section for section in parsed.sections if section.kind == "experience"
    )
    assert experience.title == "Professional Experience"
    assert plain(experience.items[0].title) == "Example Labs"
    assert experience.items[0].date == "May 2023 - Present"

    unresolved = next(
        section for section in parsed.sections if section.kind == "unresolved"
    )
    unresolved_text = [
        plain(item.bullets[0].content) for item in unresolved.items
    ]
    assert "github.com/alice" in unresolved_text
    assert "Portfolio note" in unresolved_text
    assert "Footer box note" in unresolved_text
    assert any("页眉/页脚中检测到文本框内容" in warning for warning in parsed.warnings)
    assert any("页眉/页脚中检测到图片" in warning for warning in parsed.warnings)
