from pathlib import Path
import sqlite3
from zipfile import ZipFile

import pytest

from backend.app import backup, db, location as paths, settings
from macos import runtime


def test_desktop_cli_never_guesses_or_creates_a_missing_library(monkeypatch, tmp_path):
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "AppData/Local"))
    monkeypatch.delenv("RESUME_DATA_DIR", raising=False)
    with pytest.raises(RuntimeError, match="请先打开"):
        runtime.data_directory()
    location = paths.location_file()
    location.parent.mkdir(parents=True)
    chosen = tmp_path / "原项目 data"
    location.write_text(str(chosen), encoding="utf-8")
    with pytest.raises(RuntimeError, match="找不到"):
        runtime.data_directory()
    assert not chosen.exists()
    chosen.mkdir()
    (chosen / "resumes.sqlite3").touch()
    assert runtime.data_directory() == chosen
    monkeypatch.setenv("RESUME_DATA_DIR", str(tmp_path / "override"))
    assert runtime.data_directory() == (tmp_path / "override").resolve()


@pytest.fixture
def legacy_library(tmp_path, monkeypatch):
    for key, name in [("DB_PATH", "resumes.sqlite3"), ("BACKUP_DIR", "backups"),
                      ("UPLOAD_DIR", "uploads"), ("ASSET_DIR", "assets"), ("EXPORT_DIR", "exports")]:
        monkeypatch.setattr(settings, key, tmp_path / name)
    monkeypatch.setattr(settings, "DATA_DIR", tmp_path)
    monkeypatch.setattr(db, "DB_PATH", settings.DB_PATH)
    db.init_db()
    with sqlite3.connect(settings.DB_PATH) as conn:
        conn.execute("ALTER TABLE library_entries RENAME COLUMN managed TO legacy_flag")
    (settings.UPLOAD_DIR / "resume.md").write_bytes(b"original")
    (settings.ASSET_DIR / "photo.png").write_bytes(b"photo")
    return settings.DB_PATH


def test_desktop_takes_complete_snapshot_before_schema_changes(legacy_library):
    old = legacy_library.read_bytes()
    runtime.prepare_data(linking=True)
    assert legacy_library.read_bytes() == old
    archive, = settings.BACKUP_DIR.glob("*.zip")
    backup.validate_full_backup(archive)
    with ZipFile(archive) as saved:
        assert saved.read("uploads/resume.md") == b"original"
        assert saved.read("assets/photo.png") == b"photo"
        path = settings.BACKUP_DIR / "old.sqlite3"
        path.write_bytes(saved.read("database/resumes.sqlite3"))
        with sqlite3.connect(path) as conn:
            assert "managed" not in {row[1] for row in conn.execute("PRAGMA table_info(library_entries)")}
    db.init_db()
    runtime.prepare_data()
    assert list(settings.BACKUP_DIR.glob("*.zip")) == [archive]


def test_desktop_refuses_migration_when_backup_fails(legacy_library, monkeypatch):
    old = legacy_library.read_bytes()
    def failed(*args, **kwargs):
        raise OSError("容量不足")
    monkeypatch.setattr(backup, "create_full_backup", failed)
    with pytest.raises(OSError, match="容量不足"):
        runtime.prepare_data()
    assert legacy_library.read_bytes() == old


def test_desktop_rejects_missing_or_incorrect_db(tmp_path, monkeypatch):
    path = tmp_path / "resumes.sqlite3"
    monkeypatch.setattr(settings, "DB_PATH", path)
    with pytest.raises(FileNotFoundError):
        runtime.prepare_data(require_existing=True)
    assert not path.exists()
    with sqlite3.connect(path) as conn:
        conn.execute("CREATE TABLE unrelated (id INTEGER)")
    with pytest.raises(ValueError, match="有效"):
        runtime.prepare_data(linking=True)
