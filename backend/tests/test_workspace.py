from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app import db, main
from backend.tests.fixtures import SAMPLE_MARKDOWN
from backend.tests.test_api import configure_test_storage


@pytest.fixture
def client(tmp_path, monkeypatch):
    configure_test_storage(tmp_path, monkeypatch)
    monkeypatch.setattr(main, "BACKUP_DIR", tmp_path / "backups")
    with TestClient(main.app) as c:
        yield c


def example():
    return {
        "language": "zh", "section_title": "项目经历", "section_kind": "project",
        "item": {
            "title": [{"text": "测试项目", "bold": True}],
            "subtitle": [{"text": "Submission 2027", "italic": True}],
            "date": "2024 – 2025",
            "bullets": [{"content": [
                {"text": "A* 2*3 **foo** x_y_z [x](y) C:\\Tools\n  第二行 "},
                {"text": "重点", "bold": True}, {"text": "部分", "italic": True},
            ]}],
        },
    }


def test_material_lifecycle_conflicts_and_independent_version(client):
    data = example()
    entry = client.post("/api/library", json=data).json()
    path = "/api/library/" + entry["id"]
    duplicate = client.post("/api/library", json=data)
    assert duplicate.status_code == 409 and duplicate.json()["code"] == "material_duplicate"
    assert client.get("/api/resumes").json() == []
    assert client.get("/api/library?language=en").json() == []
    assert client.get("/api/library", params={"query": "submission"}).json() == [entry]
    assert client.put(path, json=data).status_code == 422
    assert client.delete(path).status_code == 422
    section = {"title": "项目经历", "kind": "project", "items": [entry["item"]]}
    created = client.post("/api/resumes", json={
        "title": "工作版", "language": "zh", "sections": [section],
    }).json()
    assert created["sections"][0]["items"][0]["id"] != entry["item"]["id"]
    data["item"]["date"] = "2026"
    updated = client.put(path, json={**data, "revision": 0}).json()
    assert updated["revision"] == 1
    conflict = client.put(path, json={**data, "revision": 0})
    assert conflict.status_code == 409 and conflict.json()["code"] == "material_changed"
    assert client.delete(path + "?revision=0").status_code == 409
    assert client.delete(path + "?revision=1").json()["deleted_at"]
    assert client.get(path).status_code == 404
    removed = client.put(path, json={**data, "revision": 1})
    assert removed.status_code == 404 and removed.json()["code"] == "material_missing"
    assert not client.get("/api/library").json()
    assert client.get("/api/library?trash=true").json()[0]["revision"] == 2
    assert client.post(path + "/restore?revision=2").json()["revision"] == 3
    assert client.get(path).json()["item"]["date"] == "2026"
    assert client.get("/api/resumes/" + created["id"]).json() == created


def test_confirm_language_after_reimport_keeps_both_full_libraries(client):
    def upload():
        return client.post("/api/import", files={"file": ("sample.md", SAMPLE_MARKDOWN)}).json()

    first = upload()
    existing = client.get("/api/library?language=zh").json()
    version_only = client.post("/api/import?capture=false", files={"file": ("sample.md", SAMPLE_MARKDOWN)}).json()
    version_only["language"] = "en"
    client.put("/api/resumes/" + version_only["id"] + "?confirm_import=true", json=version_only).raise_for_status()
    assert client.get("/api/library?language=en").json() == []
    second = upload()
    assert len(existing) > 1 and client.get("/api/library").json() == existing
    second.update(language="en", sections=second["sections"][:1])
    path = "/api/resumes/" + second["id"] + "?confirm_import=true"
    assert client.put(path, json=second).status_code == 200
    assert client.get("/api/library?language=zh").json() == existing
    english = client.get("/api/library?language=en").json()
    assert len(english) == len(existing)
    assert all(entry["source_resume_id"] == second["id"] for entry in english)
    assert client.get("/api/resumes/" + first["id"]).json() == first
    assert client.put(path, json=second).status_code == 409
    assert client.get("/api/library?language=en").json() == english


@pytest.mark.parametrize("query", ["?capture=false", ""])
def test_import_confirmation_does_not_recapture_skipped_or_deleted_content(client, query):
    doc = client.post("/api/import" + query, files={"file": ("example.md", SAMPLE_MARKDOWN)}).json()
    entries = client.get("/api/library").json()
    if not query:
        client.delete("/api/library/" + entries[0]["id"] + "?revision=0").raise_for_status()
        client.put("/api/library/" + entries[1]["id"], json={**example(), "revision": 0}).raise_for_status()
    doc.update(language="en", sections=[])
    client.put("/api/resumes/" + doc["id"] + "?confirm_import=true", json=doc).raise_for_status()
    assert len(client.get("/api/library?language=en").json()) == max(0, len(entries) - 2)
    assert len(client.get("/api/library?language=zh").json()) == (1 if entries else 0)


def test_edited_import_is_not_relabelled_or_replaced_by_later_saves(client):
    doc = client.post("/api/import", files={"file": ("example.md", SAMPLE_MARKDOWN)}).json()
    entry = client.get("/api/library").json()[0]
    path = "/api/library/" + entry["id"]
    edited = client.put(path, json={**example(), "revision": 0}).json()
    doc["language"] = "en"
    assert client.put("/api/resumes/" + doc["id"], json=doc).status_code == 200
    with TestClient(main.app) as restart:
        assert restart.get(path).json() == edited
        assert restart.get("/api/library?language=zh").json() == [edited]


@pytest.mark.parametrize("format", ["md", "json"])
def test_exchange_preserves_materials_and_skips_duplicates(client, format):
    entry = client.post("/api/library", json=example()).json()
    data = client.get("/api/library/export?language=zh&format=" + format).content
    assert entry["id"].encode() not in data
    files = {"file": ("library." + format, data)}
    result = client.post("/api/library/import", files=files).json()
    assert (result["added"], result["skipped"]) == (0, 1)
    assert client.get("/api/resumes").json() == []
    doc = client.post("/api/import", files=files).json()
    assert db._item_identity_payload(db.get_resume(doc["id"]).sections[0].items[0]) == (
        db._item_identity_payload(db.get_material(entry["id"]).item)
    )


@pytest.mark.parametrize("format", ["md", "json"])
def test_agent_round_trip_has_no_photo_and_no_implicit_capture(client, format):
    doc = client.post("/api/import?capture=false", files={"file": ("sample.md", SAMPLE_MARKDOWN)}).json()
    path = "/api/resumes/" + doc["id"]
    doc["profile"]["photo_url"] = "/api/assets/private.png"
    doc["appearance"]["density"]["font_size_pt"] = 10.1
    saved = client.put(path, json=doc).json()
    output = client.get(path + "/exchange?format=" + format).content
    assert b"private.png" not in output and b"example.com" not in output
    contact = client.get(path + "/exchange?include_profile=true&format=" + format).content
    assert b"example.com" in contact and b"private.png" not in contact
    copy = client.post("/api/import", files={"file": ("reply." + format, output)}).json()
    assert copy["profile"]["email"] == "" and copy["profile"]["photo_url"] == ""
    assert copy["id"] != doc["id"] and copy["source"]["captured"] is False
    assert len(copy["sections"]) == len(doc["sections"])
    if format == "json":
        assert copy["appearance"] == saved["appearance"]
        assert copy["title"] == doc["title"]
    assert client.post("/api/library/reparse").json() == {"added": 0, "failed": 0}
    assert client.get("/api/library").json() == []
    assert client.get(path).json() == saved


def test_stale_copy_or_export_is_rejected_before_render(client, monkeypatch, tmp_path):
    doc = client.post("/api/resumes", json={"title": "本地", "language": "zh"}).json()
    path = "/api/resumes/" + doc["id"]
    latest = client.patch(path, json={"title": "另一窗口", "revision": 0}).json()
    rendered = []

    async def render(snapshot, *, photo_bytes=None):
        rendered.append(snapshot)
        pdf = tmp_path / "snapshot.pdf"
        pdf.write_bytes(b"%PDF-test")
        return pdf, "attachment"

    monkeypatch.setattr(main, "export_pdf", render)
    for response in (
        client.get(path + "?revision=0"),
        client.post(path + "/duplicate", json={"title": "错误副本", "revision": 0}),
        client.get(path + "/exchange?format=json&revision=0"),
        client.get(path + "/exchange?format=md&revision=0"),
        client.post(path + "/export/pdf?revision=0"),
        client.get(path + "/export/pdf?revision=0"),
    ):
        assert response.status_code == 409
        assert response.json()["current_revision"] == 1
    assert not rendered and len(client.get("/api/resumes").json()) == 1
    assert client.post(path + "/export/pdf?revision=1").is_success
    assert rendered[0].model_dump(mode="json") == latest
    assert client.get(path + "/exchange?revision=1").json()["title"] == "另一窗口"
    assert client.post(path + "/duplicate", json={"revision": 1}).is_success


def test_pdf_render_does_not_block_edits_and_keeps_original_photo(client, monkeypatch, tmp_path):
    doc = client.post("/api/resumes", json={"title": "导出前", "language": "zh"}).json()
    path = "/api/resumes/" + doc["id"]
    photo = main.ASSET_DIR / "portrait.png"
    photo.write_bytes(b"first")
    doc["profile"]["photo_url"] = "/api/assets/portrait.png"
    saved = client.put(path, json=doc).raise_for_status().json()
    started, finished = Event(), Event()
    captured = []

    async def render(snapshot, *, photo_bytes=None):
        started.set()
        while not finished.is_set():
            await asyncio.sleep(.01)
        captured.append((snapshot.title, photo_bytes))
        pdf = tmp_path / "reviewed.pdf"
        pdf.write_bytes(b"%PDF-test")
        return pdf, "attachment"

    monkeypatch.setattr(main, "export_pdf", render)
    with ThreadPoolExecutor(max_workers=2) as pool:
        export = pool.submit(client.post, path + "/export/pdf?revision=1")
        try:
            assert started.wait(3)
            photo.write_bytes(b"second")
            edit = pool.submit(client.put, path, json={**saved, "title": "继续编辑"})
            assert edit.result(timeout=3).json()["revision"] == 2
            assert not export.done()
        finally:
            finished.set()
        assert export.result(timeout=3).is_success
    assert captured == [("导出前", b"first")]


def test_pdf_with_unavailable_photo_stops_before_running_chrome(client, monkeypatch):
    doc = client.post("/api/resumes", json={"title": "照片检查", "language": "zh"}).json()
    path = "/api/resumes/" + doc["id"]

    async def unexpected(*args, **kwargs):
        pytest.fail("照片不存在时不应启动排版")

    monkeypatch.setattr(main, "export_pdf", unexpected)
    for url in ("/api/assets/missing.png", "/api/assets/%2E%2E%2Ftest.sqlite3", "https://example.org/user.png"):
        doc["profile"]["photo_url"] = url
        doc = client.put(path, json=doc).raise_for_status().json()
        response = client.post(path + "/export/pdf")
        assert response.status_code == 422
        assert "照片不可用" in response.json()["detail"]
    assert client.post("/api/resumes/missing/export/pdf").status_code == 404


def test_save_as_keeps_local_profile_layout_and_content_without_overwriting_or_recapturing(client):
    doc = client.post("/api/import", files={"file": ("sample.md", SAMPLE_MARKDOWN)}).json()
    path = "/api/resumes/" + doc["id"]
    materials = client.get("/api/library").json()
    latest = client.patch(path, json={"title": "另一窗口", "revision": 0}).json()
    doc["sections"][0]["title"] = "未保存的项目"
    doc["profile"]["photo_url"] = "/api/assets/draft.png"
    doc["appearance"]["density"]["font_size_pt"] = 10.1
    doc["title"] = "我的本地改动"
    assert client.post(path + "/save-as", json={**doc, "id": "wrong"}).status_code == 400
    assert client.post(path + "/save-as", json={**doc, "title": " "}).status_code == 422
    copy = client.post(path + "/save-as", json=doc).json()
    assert copy["id"] != doc["id"] and copy["revision"] == 0
    assert copy["source"]["captured"] is False
    assert all(copy[k] == doc[k] for k in ("title", "sections", "profile", "language", "appearance", "warnings"))
    assert client.get(path).json() == latest
    assert client.delete(path + "?revision=1").is_success
    assert client.post(path + "/save-as", json=doc).is_success
    assert client.get(path).status_code == 404
    assert client.get("/api/library").json() == materials


def test_invalid_files_do_not_create_partial_records(client):
    invalid = [
        ("bad.json", b'{"schema_version":"2.0","type":"resume","language":"zh","sections":[]}'),
        ("bad.json", b"not JSON"),
        ("bad.md", b"<!-- web-resume:1 library en -->\n## Skills\nunstructured"),
    ]
    for file in invalid:
        for route in ("/api/library/import", "/api/import"):
            assert client.post(route, files={"file": file}).status_code == 422
    assert client.get("/api/library").json() == client.get("/api/resumes").json() == []


def test_full_backup_restores_material_trash_and_rejects_stale_write(client):
    entry = client.post("/api/library", json=example()).json()
    path = "/api/library/" + entry["id"]
    client.delete(path + "?revision=0")
    backup = client.post("/api/backup").content
    client.post(path + "/restore?revision=1")
    assert client.post("/api/restore", files={"file": ("snapshot.zip", backup)}).is_success
    assert client.get("/api/library").json() == []
    assert client.get("/api/library?trash=true").json()[0]["id"] == entry["id"]
    assert client.post(path + "/restore?revision=1").status_code == 409


def test_invalid_material_backup_stops_before_replacing_library(client, tmp_path):
    entry = client.post("/api/library", json=example()).json()
    backup = db.backup_database(tmp_path / "damaged.sqlite3")
    with sqlite3.connect(backup) as connection:
        connection.execute("UPDATE library_entries SET item_payload = 'not json'")
    with pytest.raises(db.InvalidBackupError, match="素材数据无效"):
        db.restore_database(backup)
    assert client.get("/api/library").json() == [entry]


def test_cli_no_browser_agent_workflow(tmp_path):
    def run(*args, data=None, failed=False):
        p = subprocess.run(
            [sys.executable, "-m", "backend.app.cli", *args, "--json"],
            cwd=Path(__file__).resolve().parents[2],
            env={**os.environ, "RESUME_DATA_DIR": str(tmp_path / "data"),
                 "PYTHONUTF8": "1", "WEBRESUME_CWD": str(tmp_path)},
            capture_output=True, encoding="utf-8", input=json.dumps(data) if data else None,
        )
        assert p.returncode == (1 if failed else 0), p.stderr
        return json.loads(p.stderr if failed else p.stdout)

    entry = run("library", "create", "--file", "-", data=example())
    assert run("library", "search", "测试")[0]["id"] == entry["id"]
    blank = run("resume", "create", "--name", "空白版")
    args = ["resume", "add", blank["id"], "--entry", entry["id"],
            "--bullet", entry["item"]["bullets"][0]["id"]]
    added = run(*args, "--revision", "0")
    assert added["sections"][0]["items"][0]["bullets"][0]["id"] != entry["item"]["bullets"][0]["id"]
    assert "409" in run(*args, "--revision", "0", failed=True)["error"]
    assert "没有可追加" in run(*args, "--revision", "1", "--item",
                         added["sections"][0]["items"][0]["id"], failed=True)["error"]
    doc = run("resume", "create", "--entry", entry["id"], "--name", "岗位版")
    copy = run("resume", "duplicate", doc["id"], "--name", "副本")
    patch = {"revision": 0, "sections": copy["sections"]}
    patch["sections"][0]["items"][0]["date"] = "2027"
    assert run("resume", "edit", copy["id"], "--file", "-", data=patch)["revision"] == 1
    assert "409" in run("resume", "edit", copy["id"], "--file", "-", data=patch, failed=True)["error"]
    assert run("resume", "get", doc["id"]) == doc
    save = ["resume", "save-item", copy["id"], "--item", copy["sections"][0]["items"][0]["id"]]
    assert "409" in run(*save, "--revision", "0", failed=True)["error"]
    assert len(run("library", "list")) == 1
    run(*save, "--revision", "1")
    assert len(run("library", "list")) == 2
    for action in ["duplicate", "export"]:
        assert "409" in run("resume", action, copy["id"], "--revision", "0", failed=True)["error"]
    assert "409" in run("resume", "export", copy["id"], "--format", "md", "--revision", "0",
                        "-o", "副本.md", failed=True)["error"]
    assert not (tmp_path / "副本.md").exists()
    run("resume", "export", copy["id"], "--format", "json", "--revision", "1", "-o", "副本.json")
    assert run("resume", "import", "副本.json")["id"] != copy["id"]
    assert run("resume", "delete", copy["id"], "--revision", "1")["ok"]
    assert run("resume", "restore", copy["id"], "--revision", "2")["revision"] == 3
