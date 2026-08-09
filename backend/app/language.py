from __future__ import annotations

import re
from typing import Any, Literal


ResumeLanguage = Literal["zh", "en"]

_CJK_PATTERN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]")
_LATIN_PATTERN = re.compile(r"[A-Za-z]")
_CHINESE_RESUME_HEADING_PATTERN = re.compile(
    r"教育(?:经历|背景)?|项目(?:经历)?|科研(?:经历)?|实习(?:经历)?|"
    r"工作(?:经历)?|专业技能|其他能力|获奖(?:经历)?|荣誉(?:奖项)?|校园(?:经历)?"
)


def detect_resume_language(text: str) -> ResumeLanguage:
    """Conservatively distinguish Chinese and English resume content."""

    cjk_count = len(_CJK_PATTERN.findall(text))
    latin_count = len(_LATIN_PATTERN.findall(text))
    if cjk_count == 0:
        return "en" if latin_count else "zh"
    if _CHINESE_RESUME_HEADING_PATTERN.search(text) and cjk_count >= 6:
        return "zh"
    if cjk_count >= 30:
        return "zh"
    if cjk_count >= 8 and cjk_count >= latin_count * 0.05:
        return "zh"
    return "en"


def resume_payload_text(payload: dict[str, Any]) -> str:
    """Collect visible resume text from a legacy JSON payload."""

    parts: list[str] = []
    profile = payload.get("profile")
    if isinstance(profile, dict):
        parts.extend(
            str(profile.get(field, "")) for field in ("name", "email", "phone")
        )
    for section in payload.get("sections", []):
        if not isinstance(section, dict):
            continue
        parts.append(str(section.get("title", "")))
        for item in section.get("items", []):
            if not isinstance(item, dict):
                continue
            parts.append(str(item.get("date", "")))
            for field in ("title", "subtitle"):
                for span in item.get(field, []):
                    if isinstance(span, dict):
                        parts.append(str(span.get("text", "")))
            for bullet in item.get("bullets", []):
                if not isinstance(bullet, dict):
                    continue
                for span in bullet.get("content", []):
                    if isinstance(span, dict):
                        parts.append(str(span.get("text", "")))
    return "\n".join(parts)
