"""Exercise an actual bundle in a private directory, including a pre-upgrade library."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import os
import plistlib
import sqlite3
import subprocess
import tempfile
from zipfile import ZipFile

import httpx
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]


def verify(app: Path, *, window: bool):
    app = app.resolve()
    if window:
        with (app / "Contents/Info.plist").open("rb") as file:
            if plistlib.load(file)["CFBundleIdentifier"] != "io.github.dimbaby.webresume.test":
                raise ValueError("窗口测试只能针对隔离的 smoke 构建运行。")
    cli = app / "Contents/Resources/runtime/webresume"
    assert not any(p.suffix in {".db", ".sqlite3", ".mdx", ".docx", ".pdf"}
                   or p.name in {"uploads", "resumes.sqlite3", "location.txt", ".env"}
                   or (p.is_symlink() and not p.resolve().is_relative_to(app))
                   for p in app.rglob("*")), "应用不应包含个人数据或外部符号链接"
    base = Path(tempfile.mkdtemp(prefix="Web Resume 测试-")).resolve()
    data = base / "测试 data"
    env = dict(os.environ, RESUME_DATA_DIR=str(data), PATH="/usr/bin:/bin:/usr/sbin:/sbin")
    env.pop("WEBRESUME_CWD", None)
    env.pop("CHROME_PATH", None)
    env.pop("WEBRESUME_SHARED", None)

    def command(*args):
        return subprocess.check_output([cli, *args], cwd=base, env=env, text=True, timeout=90)

    def query(*args):
        return json.loads(command(*args, "--json"))

    assert command("--data-dir").strip() == str(data)
    assert query("resume", "list") == []
    doc = query("resume", "import", ROOT / "docs/examples/resume-zh.md", "--capture")
    entries = query("library", "list")
    assert entries and len(doc["sections"]) == 4
    copy = query("resume", "duplicate", doc["id"], "--name", "另一个版本")
    query("resume", "delete", copy["id"], "--revision", str(copy["revision"]))
    if window:
        support = base / "Library/Application Support/Web Resume"
        support.mkdir(parents=True)
        (support / "location.txt").write_text(str(data))
        env.pop("RESUME_DATA_DIR")
        env.update(HOME=str(base), SMOKE_HOME=str(base))
        subprocess.run([app / "Contents/MacOS/Web Resume"], check=True, timeout=75, env=env, cwd=base)
        assert (data / "resumes.sqlite3").exists()
        old_data = data
        data = support / "data"
        link = base / ".local/bin/webresume"
        assert link.is_symlink() and link.resolve() == cli.resolve()
        assert subprocess.check_output([link, "--data-dir"], text=True, env=env).strip() == str(data)
        assert command("--data-dir").strip() == str(data)
        assert query("resume", "list")[0]["title"] == "Mac 自动保存"
        source = ROOT / "bin/webresume"
        source_env = {**env, "PATH": os.environ["PATH"]}
        def original(*args):
            return subprocess.check_output([source, *args], cwd=base, env=source_env, text=True, timeout=60).strip()
        assert original("--data-dir") == str(data)
        if (ROOT / ".venv/bin/python").is_file():
            current = json.loads(original("resume", "get", doc["id"], "--json"))
            assert current["title"] == "Mac 自动保存"
            original("resume", "rename", doc["id"], "--name", "源码 CLI", "--revision",
                     str(current["revision"]), "--json")
            assert query("resume", "get", doc["id"])["title"] == "源码 CLI"
            command("--workspace", "switch", old_data)
            assert original("--data-dir") == str(old_data)
            assert query("resume", "get", doc["id"])["title"] == doc["title"]
            command("--workspace", "switch", data)
            assert original("--data-dir") == str(data)
            print("原版入口、App 和内置 CLI 双向验证通过", flush=True)
        env["RESUME_DATA_DIR"] = str(data)
        pdf = base / "window.pdf"
    else:
        result = query("resume", "export", doc["id"], "--format", "pdf")
        pdf = Path(result["path"])
        assert result["pages"] == 1
    reader = PdfReader(pdf)
    assert len(reader.pages) == 1 and "东海大学" in reader.pages[0].extract_text()
    assert abs(float(reader.pages[0].mediabox.width) - 595) < 2

    # Use the schema from before editable library entries. The first desktop
    # connection must back up the old schema and the import BEFORE migrating.
    with sqlite3.connect(data / "resumes.sqlite3") as conn:
        conn.execute("ALTER TABLE library_entries RENAME COLUMN managed TO legacy_flag")
    with subprocess.Popen([cli, "--desktop", "--link"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True, env=env, cwd=base) as worker:
        try:
            info = json.loads(worker.stdout.readline())
            with httpx.Client(base_url=info["origin"], trust_env=False, timeout=45) as client:
                assert client.get("/api/resumes").status_code == 403
                client.cookies.set("webresume", info["token"])
                assert client.get("/api/resumes").json()[0]["id"] == doc["id"]
                assert client.get("/api/trash").json()[0]["id"] == copy["id"]
                assert client.post("/api/backup", headers={"Origin": "https://example.org"}).status_code == 403
                assert client.get("/api/resumes", headers={"Host": "example.org"}).status_code == 403
                assert client.get("/").status_code == 200
                if not window:
                    export = client.post(f"/api/resumes/{doc['id']}/export/pdf")
                    assert export.content.startswith(b"%PDF-"), export.text[:300]
        finally:
            worker.stdin.close()
            assert worker.wait(timeout=12) == 0
    assert len(query("library", "list")) == len(entries)
    archive = max((data / "backups").glob("web-resume-*.zip"), key=lambda p: p.stat().st_mtime_ns)
    daily, = (data / "backups").glob("daily-*.zip")
    with ZipFile(daily) as saved:
        assert saved.testzip() is None
    with ZipFile(archive) as saved:
        assert saved.testzip() is None
        assert saved.read("uploads/" + doc["id"] + ".md") == (ROOT / "docs/examples/resume-zh.md").read_bytes()
        with sqlite3.connect(":memory:") as db:
            db.deserialize(saved.read("database/resumes.sqlite3"))
            assert "managed" not in {r[1] for r in db.execute("PRAGMA table_info(library_entries)")}
            assert db.execute("SELECT count(*) FROM resumes").fetchone()[0] == 2
    assert query("resume", "get", doc["id"])["id"] == doc["id"]
    print("验证通过：隔离资料库、CLI、PDF、回收站、升级前完整备份、本地会话与退出。", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("app", type=Path)
    parser.add_argument("--window", action="store_true")
    options = parser.parse_args()
    verify(options.app, window=options.window)
