from __future__ import annotations

import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from datetime import date, timedelta
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

from backend.app import db, location, main, settings, workspace
from backend.tests.fixtures import SAMPLE_MARKDOWN


@pytest.fixture
def shared(tmp_path, monkeypatch):
    root = tmp_path / "原始 项目" / "data"
    root.mkdir(parents=True)
    config = tmp_path / "location.txt"
    config.write_text(str(root), encoding="utf-8")
    monkeypatch.setattr(location, "location_file", lambda: config)
    monkeypatch.setattr(location, "tracks_selection", lambda: True)
    monkeypatch.setattr(settings, "DATA_DIR", root)
    monkeypatch.setattr(db, "DB_PATH", root / "resumes.sqlite3")
    for name, folder in (("ASSET_DIR", "assets"), ("UPLOAD_DIR", "uploads"),
                         ("BACKUP_DIR", "backups"), ("EXPORT_DIR", "exports")):
        monkeypatch.setattr(settings, name, root / folder)
        if hasattr(main, name):
            monkeypatch.setattr(main, name, root / folder)
    with TestClient(main.app) as client:
        client.headers["x-web-resume"] = "settings"
        doc = client.post("/api/import", files={"file": ("resume.md", SAMPLE_MARKDOWN)}).json()
        assert doc["revision"] == 0
        yield client, root, doc


def test_daily_snapshot_and_history_restore(shared, monkeypatch):
    client, root, doc = shared
    assert client.get("/api/settings").json()["history"] == []
    path = "/api/resumes/" + doc["id"]
    assert client.get(path).is_success
    assert client.get("/api/library/export?language=zh").is_success
    assert not list((root / "backups").glob("daily-*.zip"))
    for version in range(2):
        assert client.patch(path, json={"title": str(version), "revision": version}).is_success
    daily, = client.get("/api/settings").json()["history"]
    assert daily["kind"] == "daily"
    assert client.post("/api/settings/restore", params={"name": "../x.zip"}).status_code == 422
    assert client.post("/api/settings/restore", params={"name": daily["name"]}).is_success
    recovered = client.get(path).json()
    assert recovered["title"] == doc["title"] and recovered["revision"] > 2
    assert client.patch(path, json={"title": "覆盖", "revision": 2}).status_code == 409
    assert {s["kind"] for s in client.get("/api/settings").json()["history"]} == {"daily", "pre-restore"}
    class Tomorrow(date):
        @classmethod
        def today(cls):
            return date.today() + timedelta(days=1)
    monkeypatch.setattr(workspace, "date", Tomorrow)
    assert client.post("/api/library/reparse").is_success
    assert len(list((root / "backups").glob("daily-*.zip"))) == 2


def test_backup_failure_cannot_change_files_or_data(shared, monkeypatch):
    client, root, doc = shared
    def full(*args, **kwargs):
        raise OSError("磁盘空间不足")
    monkeypatch.setattr(workspace.backup, "create_full_backup", full)
    result = client.post("/api/import", files={"file": ("more.md", SAMPLE_MARKDOWN)})
    assert result.status_code == 503 and "空间不足" in result.json()["detail"]
    assert len(list((root / "uploads").iterdir())) == 1
    assert len(client.get("/api/resumes").json()) == 1
    assert client.put("/api/settings/automatic?enabled=false").json()["automatic"] is False
    assert not workspace.automatic(root)
    assert client.patch("/api/resumes/" + doc["id"], json={"title": "updated", "revision": 0}).is_success


def test_two_writers_share_one_recovery_point(shared):
    client, root, doc = shared
    def edit(title):
        return client.patch("/api/resumes/" + doc["id"], json={"title": title, "revision": 0}).status_code
    with ThreadPoolExecutor(2) as pool:
        assert sorted(pool.map(edit, ["A", "B"])) == [200, 409]
    archive, = (root / "backups").glob("daily-*.zip")
    with ZipFile(archive) as saved:
        assert saved.testzip() is None
        assert json.loads(saved.read("manifest.json"))["files"]


def test_manual_history_and_broken_zip(shared):
    client, root, doc = shared
    saved, = client.post("/api/settings/snapshot").json()["history"]
    assert saved["kind"] == "manual"
    (root / "backups" / "broken.zip").write_bytes(b"bad file")
    assert client.post("/api/settings/restore?name=broken.zip").status_code == 422
    assert db.get_resume(doc["id"]).revision == 0


def test_snapshot_releases_handles_before_rename(shared, tmp_path, monkeypatch):
    # Retain references so this fails on every platform if close relies on GC.
    original = sqlite3.connect
    connections = []

    def track(*args, **kwargs):
        handle = original(*args, **kwargs)
        connections.append(handle)
        return handle

    monkeypatch.setattr(sqlite3, "connect", track)
    db.snapshot_existing_database(tmp_path / "snapshot.partial")
    client, _, doc = shared
    assert client.get("/api/settings").is_success
    assert client.get("/api/resumes").is_success
    assert client.get("/api/library").is_success
    assert client.patch("/api/resumes/" + doc["id"], json={"title": "保存", "revision": 0}).is_success
    assert client.put("/api/resumes/" + doc["id"], json=doc).status_code == 409
    with pytest.raises(ValueError):
        with db.connect() as connection:
            connection.execute("UPDATE resumes SET revision=77")
            raise ValueError("模拟失败")
    assert db.get_resume(doc["id"]).revision == 1
    assert connections
    for handle in connections:
        with pytest.raises(sqlite3.ProgrammingError, match="closed"):
            handle.in_transaction


def test_summaries_and_profile_without_full_documents_or_legacy_regressions(shared, monkeypatch):
    client, _, doc = shared
    newer = db.create_resume({"id": "second", "title": "移除", "profile": {"name": "禁止复用"}})
    assert db.delete_resume(newer.id, 0)
    with db.connect() as connection:
        legacy = {k: v for k, v in doc.items() if k != "language"}
        legacy["profile"] = {"name": "Jane"}
        legacy["sections"] = [{"title": "Experience"}]
        connection.execute("UPDATE resumes SET payload=?, revision=6 WHERE id=?",
                           (json.dumps(legacy), doc["id"]))
    monkeypatch.setattr(db, "_document_from_row", lambda _: pytest.fail("不应读取完整正文"))
    summary, = client.get("/api/resumes").json()
    assert summary["language"] == "en" and summary["section_count"] == 1
    assert summary["revision"] == 6 and summary["source_filename"] == "resume.md"
    assert client.get("/api/trash").json()[0]["id"] == newer.id
    assert db.latest_profile().name == "Jane"


def test_move_keeps_original_and_blocks_old_server(shared, tmp_path):
    client, root, doc = shared
    (root / "exports" / "saved.pdf").write_bytes(b"saved pdf")
    (root / "assets" / "photo.png").write_bytes(b"image")
    client.put("/api/settings/automatic?enabled=false")
    assert client.delete(f"/api/resumes/{doc['id']}?revision=0").is_success
    dest = tmp_path / "独立 库"
    old = db.DB_PATH.read_bytes()
    workspace.relocate(dest, migrate=True)
    assert location.selected_directory() == dest
    assert db.DB_PATH.read_bytes() == old
    assert not workspace.automatic(dest)
    for name in ("assets/photo.png", "exports/saved.pdf", "uploads/" + doc["id"] + ".md"):
        assert (root / name).read_bytes() == (dest / name).read_bytes()
    with sqlite3.connect(dest / "resumes.sqlite3") as conn:
        assert conn.execute("SELECT count(*) FROM resumes WHERE deleted_at IS NOT NULL").fetchone()[0] == 1
        assert conn.execute("SELECT count(*) FROM library_entries").fetchone()[0] > 0
    archive, = (dest / "backups").glob("web-resume-*.zip")
    workspace.backup.validate_full_backup(archive)
    assert client.post("/api/library/reparse").status_code == 503
    assert client.get("/api/resumes").status_code == 503


def test_failed_switch_never_publishes_or_overwrites(shared, tmp_path, monkeypatch):
    _, root, doc = shared
    taken = tmp_path / "已有"
    taken.mkdir()
    protected = taken / "resumes.sqlite3"
    protected.write_bytes(b"not a db")
    with pytest.raises(workspace.WorkspaceError):
        workspace.relocate(taken, migrate=True)
    with pytest.raises(db.InvalidBackupError):
        workspace.relocate(taken, migrate=False)
    with pytest.raises(workspace.WorkspaceError):
        workspace.relocate(root / "nested", migrate=True)
    def fail(*args):
        raise OSError("校验失败")
    monkeypatch.setattr(workspace, "_copy_files", fail)
    with pytest.raises(OSError):
        workspace.relocate(tmp_path / "新库", migrate=True)
    assert not (tmp_path / "新库").exists()
    assert location.selected_directory() == root
    assert protected.read_bytes() == b"not a db"
    assert db.get_resume(doc["id"]).revision == 0
