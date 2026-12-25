"""Resolve a workspace without creating it. Source and packaged clients share this file."""
from __future__ import annotations

import os
import sys
from pathlib import Path


def location_file() -> Path:
    if sys.platform == "win32":
        return Path(os.getenv("LOCALAPPDATA") or Path.home() / "AppData/Local") / "Web Resume/location.txt"
    return Path.home() / "Library/Application Support/Web Resume/location.txt"


def selected_directory(default: Path | None = None) -> Path:
    config = location_file()
    if not config.is_file():
        if default is not None:
            return default.resolve()
        raise RuntimeError("请先打开 Web Resume 选择资料库，或指定 RESUME_DATA_DIR。")
    path = Path(config.read_text(encoding="utf-8").rstrip("\r\n"))
    if not path.is_absolute() or not (path / "resumes.sqlite3").is_file():
        raise RuntimeError("找不到已选资料库，请打开 Web Resume 重新选择目录。")
    return path.resolve()


def data_directory(default: Path | None = None) -> Path:
    override = os.getenv("RESUME_DATA_DIR")
    if override:
        return Path(override).expanduser().resolve()
    if default is not None and sys.platform not in ("darwin", "win32"):
        return default.resolve()
    return selected_directory(default)


def tracks_selection() -> bool:
    return sys.platform in ("darwin", "win32") and (
        not os.getenv("RESUME_DATA_DIR") or os.getenv("WEBRESUME_SHARED") == "1"
    )
