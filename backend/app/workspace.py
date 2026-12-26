"""Local workspace coordination across HTTP, CLI and the desktop process."""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import sqlite3
import time
from contextlib import closing, contextmanager
from datetime import date, datetime
from functools import lru_cache
from pathlib import Path
from uuid import uuid4

from . import backup, db, location


class WorkspaceError(RuntimeError):
    pass


def check_current(root: Path) -> None:
    if location.tracks_selection() and (location.location_file().exists()
                                        or os.getenv("WEBRESUME_SHARED") == "1"):
        try:
            current = location.selected_directory()
        except RuntimeError as error:
            raise WorkspaceError(str(error)) from error
        if current != root.resolve():
            raise WorkspaceError("资料库已切换，为防止写入旧库，请重新启动当前服务。")


@contextmanager
def locked(root: Path):
    """Advisory lock covering database + attachments, across workers and CLI."""
    check_current(root)
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (root / ".webresume.lock").open("a+b") as handle:
        if os.name == "nt":
            import msvcrt
            def acquire():
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            def acquire():
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        until = time.monotonic() + 15
        while True:
            try:
                acquire()
                break
            except OSError as error:
                if time.monotonic() >= until:
                    raise WorkspaceError("资料库正忙，请稍后重试。") from error
            time.sleep(.05)
        # Recheck *after* queueing: a migration can change the active path.
        check_current(root)
        yield


def atomic_text(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    temp = path.with_name("." + path.name + "-" + uuid4().hex)
    with temp.open("x", encoding="utf-8") as file:
        temp.chmod(0o600)
        file.write(text)
        file.flush()
        os.fsync(file.fileno())
    temp.replace(path)


def preference(root: Path) -> Path:
    return root / ".webresume-settings.json"


def automatic(root: Path) -> bool:
    try:
        return json.loads(preference(root).read_text(encoding="utf-8")).get("automatic") is not False
    except (FileNotFoundError, ValueError, AttributeError):
        return True


def set_automatic(root: Path, enabled: bool):
    atomic_text(preference(root), json.dumps({"automatic": enabled}))


@lru_cache(maxsize=8)
def _verified(path: Path, modified_ns: int, size: int) -> None:
    # Recheck after replacement or truncation, not on every autosave.
    backup.validate_full_backup(path)


def snapshot(root: Path, *, daily=False) -> Path:
    folder = root / "backups"
    name = ("daily-" + date.today().isoformat() if daily else
            "web-resume-" + db.utcnow().strftime("%Y%m%dT%H%M%SZ") + "-" + uuid4().hex[:8])
    target = folder / (name + ".zip")
    if target.exists():
        if not daily or target.is_symlink() or not target.is_file():
            raise WorkspaceError("备份路径已被占用，请检查 backups 文件夹。")
        stat = target.stat()
        _verified(target, stat.st_mtime_ns, stat.st_size)
        return target
    temp = folder / ("." + name + "-" + uuid4().hex + ".partial")
    backup.create_full_backup(backup_dir=folder, asset_dir=root / "assets", upload_dir=root / "uploads",
                              destination=temp, before_migration=True)
    temp.chmod(0o600)
    backup.validate_full_backup(temp)
    temp.replace(target)
    return target


def before_edit(root: Path):
    try:
        if not automatic(root):
            return
        with db.connect() as conn:
            if not conn.execute("SELECT EXISTS(SELECT 1 FROM resumes) OR "
                                "EXISTS(SELECT 1 FROM library_entries)").fetchone()[0]:
                return
        snapshot(root, daily=True)
    except Exception as error:
        raise WorkspaceError(f"自动备份失败，未保存本次修改。请检查空间与权限：{error}") from error


def history(root: Path) -> list[dict]:
    result = []
    for path in (root / "backups").glob("*.zip"):
        if path.is_symlink() or not path.is_file() or path.name.startswith("."):
            continue
        stat = path.stat()
        kind = next((prefix for prefix in ("daily", "pre-restore", "imported")
                     if path.name.startswith(prefix + "-")), "manual")
        result.append({"name": path.name, "kind": kind, "bytes": stat.st_size,
                       "time": datetime.fromtimestamp(stat.st_mtime).astimezone().isoformat()})
    return sorted(result, key=lambda row: row["time"], reverse=True)


def info(root: Path):
    with db.connect() as conn:
        counts = [conn.execute("SELECT count(*) FROM " + table + " WHERE deleted_at IS NULL").fetchone()[0]
                  for table in ("resumes", "library_entries")]
    return {"path": str(root), "automatic": automatic(root), "history": history(root),
            "resumes": counts[0], "materials": counts[1],
            "standard": root.resolve() == (location.location_file().parent / "data").resolve(),
            "shared": location.tracks_selection() and location.location_file().is_file()}


def restore_history(root: Path, name: str):
    if not any(row["name"] == name for row in history(root)):
        raise WorkspaceError("备份文件不存在，请刷新后重试。")
    result = backup.restore_full_backup(root / "backups" / name, backup_dir=root / "backups",
                                        asset_dir=root / "assets", upload_dir=root / "uploads")
    return {"safety_backup": result.safety_backup.name}


def _digest(path: Path) -> bytes:
    with path.open("rb") as file:
        digest = hashlib.sha256()
        for block in iter(lambda: file.read(1024 * 1024), b""):
            digest.update(block)
        return digest.digest()


def _copy_files(source: Path, target: Path) -> None:
    if source.is_symlink():
        raise WorkspaceError("资料库中有符号链接，已停止迁移：" + source.name)
    if source.is_dir():
        target.mkdir(mode=0o700)
        for child in source.iterdir():
            _copy_files(child, target / child.name)
    elif source.is_file():
        with source.open("rb") as reader, target.open("xb") as writer:
            shutil.copyfileobj(reader, writer)
        if _digest(source) != _digest(target):
            raise WorkspaceError("复制后校验失败：" + source.name)
        shutil.copystat(source, target)
    else:
        raise WorkspaceError("无法迁移特殊文件：" + source.name)


def relocate(target: Path, *, migrate: bool) -> Path:
    """One-way copy or point at another library. Publish only after validation."""
    root = db.DB_PATH.parent.resolve()
    target = target.expanduser().resolve()
    if not location.tracks_selection() or not location.location_file().is_file():
        raise WorkspaceError("独立环境不能切换系统资料库。请从应用程序打开 Web Resume。")
    if root == target or target in root.parents or root in target.parents:
        raise WorkspaceError("请选择与当前资料库互不包含的其他目录。")
    if any(part.lower().endswith(".app") for part in target.parts):
        raise WorkspaceError("不能把资料库放在应用程序包内。")
    with locked(root):
        if migrate:
            if target.exists():
                raise WorkspaceError("目标已存在，请选择新的文件夹名称。已有资料库可直接切换。")
            snapshot(root)
            target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            staging = target.with_name(".webresume-migration-" + uuid4().hex)
            staging.mkdir(mode=0o700)
            db.snapshot_existing_database(staging / "resumes.sqlite3")
            for name in ("assets", "uploads", "backups", "exports", preference(root).name):
                if (root / name).exists():
                    _copy_files(root / name, staging / name)
            db.validate_backup(staging / "resumes.sqlite3")
            if target.exists():
                raise WorkspaceError("目标目录已被占用，原库仍在使用。")
            staging.rename(target)
        else:
            candidate = target / "resumes.sqlite3"
            if not candidate.is_file() or candidate.is_symlink():
                raise WorkspaceError("该目录没有有效的 resumes.sqlite3。")
            db.validate_backup(candidate)
            snapshot(root)
        # Check write permissions and ensure SQLite can acquire a write lock
        # without changing the destination data.
        with closing(sqlite3.connect((target / "resumes.sqlite3").as_uri() + "?mode=rw", uri=True)) as conn:
            conn.execute("BEGIN IMMEDIATE")
            conn.rollback()
        check_current(root)
        atomic_text(location.location_file(), str(target))
    return target
