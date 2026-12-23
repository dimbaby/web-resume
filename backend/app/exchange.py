"""Portable content, separate from full backups and from database identities."""
from __future__ import annotations

import json
import re
from typing import Literal, Optional
from uuid import uuid4

from pydantic import BaseModel, ValidationError

from .language import ResumeLanguage
from .parsers import ParsedResume, parse_resume, section_kind
from .schemas import (
    LibraryEntry, ResumeAppearance, ResumeBullet, ResumeDocument, ResumeItem,
    ResumeProfile, ResumeSection, RichText, RichTextSpan,
)

Format = Literal["md", "json"]
MARKER = "<!-- web-resume:1 "


def clone_sections(sections: list[ResumeSection]) -> list[ResumeSection]:
    copies = [section.model_copy(deep=True) for section in sections]
    for section in copies:
        section.id = uuid4().hex
        for item in section.items:
            item.id = uuid4().hex
            for bullet in item.bullets:
                bullet.id = uuid4().hex
    return copies


def group_entries(entries: list[LibraryEntry]) -> list[ResumeSection]:
    groups: dict[tuple[str, str], ResumeSection] = {}
    for entry in entries:
        key = (entry.section_kind, entry.section_title)
        if key not in groups:
            groups[key] = ResumeSection(id=uuid4().hex, kind=entry.section_kind, title=entry.section_title)
        groups[key].items.append(entry.item)
    return list(groups.values())


class Exchange(BaseModel, extra="forbid"):
    schema_version: Literal["1.0"]
    type: Literal["library", "resume"]
    language: ResumeLanguage
    title: str = ""
    profile: Optional[ResumeProfile] = None
    appearance: Optional[ResumeAppearance] = None
    sections: list[ResumeSection]

    @classmethod
    def from_resume(cls, doc: ResumeDocument, include_profile: bool):
        profile = doc.profile.model_copy(update={"photo_url": ""}) if include_profile else None
        return cls(schema_version="1.0", type="resume", language=doc.language,
                   title=doc.title, profile=profile, appearance=doc.appearance, sections=doc.sections)

    def encode(self, format: Format) -> bytes:
        if format == "json":
            return self.model_dump_json(indent=2, exclude_none=True, exclude={
                "profile": {"photo_url"},
                "sections": {"__all__": {"id": True, "items": {"__all__": {
                    "id": True, "bullets": {"__all__": {"id"}}
                }}}},
            }).encode()
        lines = [f"{MARKER}{self.type} {self.language} -->"]
        if self.profile:
            if self.profile.name:
                lines.append("# " + self.profile.name)
            if self.profile.email:
                lines.append("Email: " + self.profile.email)
            if self.profile.phone:
                lines.append("Phone: " + self.profile.phone)
        for section in self.sections:
            lines.extend(["", "## " + section.title.replace("\n", " ")])
            for item in section.items:
                lines.extend(["", "### " + _markdown(item.title)])
                if item.date:
                    lines.append("Date: " + item.date.replace("\n", " "))
                if item.subtitle:
                    lines.append("Subtitle: " + _markdown(item.subtitle))
                lines.extend("- " + _markdown(b.content) for b in item.bullets)
        return ("\n".join(lines) + "\n").encode()


def _markdown(spans: RichText) -> str:
    parts = []
    for span in spans:
        if not span.text:
            continue
        marker = ("**" if span.bold else "") + ("*" if span.italic else "")
        text = span.text.replace("\\", "\\\\").replace("*", "\\*").replace("\n", "\n  ")
        parts.append(marker + text + marker)
    return "".join(parts)


def _read_markdown(text: str) -> Exchange:
    header, *lines = text.splitlines()
    parts = header.removeprefix(MARKER).removesuffix(" -->").split()
    if len(parts) != 2:
        raise ValueError("无法识别 Web Resume Markdown 文件头。")
    profile = ResumeProfile()
    sections: list[ResumeSection] = []
    item = None
    logical: list[str] = []
    for line in lines:
        if line.startswith("  ") and logical:
            logical[-1] += "\n" + line[2:]
        elif line.strip():
            logical.append(line)
    for line in logical:
        if line.startswith("## "):
            title = line[3:]
            sections.append(ResumeSection(id=uuid4().hex, kind=section_kind(title), title=title))
            item = None
        elif line.rstrip() == "###" or line.startswith("### "):
            if not sections:
                raise ValueError("经历必须在模块下。")
            item = ResumeItem(id=uuid4().hex, title=_inline(line[4:]))
            sections[-1].items.append(item)
        elif not sections and line.startswith("# "):
            profile.name = line[2:]
        elif not sections and line.startswith("Email: "):
            profile.email = line[7:]
        elif not sections and line.startswith("Phone: "):
            profile.phone = line[7:]
        elif item and line.startswith("Date: ") and not item.date:
            item.date = line[6:]
        elif item and line.startswith("Subtitle: ") and not item.subtitle:
            item.subtitle = _inline(line[10:])
        elif item and (line.startswith("- ") or line == "-"):
            item.bullets.append(ResumeBullet(id=uuid4().hex, content=_inline(line[2:])))
        else:
            raise ValueError("交换文件中有未识别的行，请使用 ## 模块、### 经历、- 要点，或移除文件头按普通 Markdown 导入。")
    return Exchange(schema_version="1.0", type=parts[0], language=parts[1],
                    profile=profile, sections=sections)


def _inline(text: str) -> RichText:
    # Our own Markdown files use only stars and two escapes. Passing them back
    # through the general importer would interpret links, underscores and A*.
    spans: RichText = []
    tokens = re.split(r"(\\[\\*]|\*+)", text)
    marker = ""
    buffer: list[str] = []
    for index, token in enumerate(tokens):
        if index % 2 == 0 or token.startswith("\\"):
            buffer.append(token if index % 2 == 0 else token[1:])
            continue
        if marker:
            if not token.startswith(marker):
                buffer.append(token)
                continue
            spans.append(RichTextSpan(text="".join(buffer), bold=len(marker) >= 2,
                                      italic=len(marker) in (1, 3)))
            buffer.clear()
            token = token[len(marker):]
            marker = ""
        if len(token) > 3:
            buffer.append(token)
        elif token:
            if any(buffer):
                spans.append(RichTextSpan(text="".join(buffer)))
            buffer.clear()
            marker = token
    if marker or any(buffer):
        spans.append(RichTextSpan(text=marker + "".join(buffer)))
    return spans


def decode(filename: str, data: bytes) -> tuple[ParsedResume, Exchange | None]:
    try:
        if filename.lower().endswith(".json"):
            packet = Exchange.model_validate(json.loads(data.decode("utf-8-sig")))
        elif filename.lower().endswith((".md", ".markdown")) and data.removeprefix(b"\xef\xbb\xbf").startswith(MARKER.encode()):
            packet = _read_markdown(data.decode("utf-8-sig"))
        else:
            return parse_resume(filename, data), None
    except (ValidationError, json.JSONDecodeError, UnicodeError, RecursionError) as exc:
        raise ValueError("文件格式无效，请检查 Web Resume 1.0 结构及语言、模块、经历和要点字段。") from exc
    profile = packet.profile or ResumeProfile()
    profile.photo_url = ""
    return ParsedResume(language=packet.language, profile=profile,
                        sections=clone_sections(packet.sections)), packet
