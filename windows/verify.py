"""Verify the embedded installer payload; run native worker/CLI tests on Windows."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def digest(file):
    with file.open("rb") as src:
        return hashlib.file_digest(src, "sha256").digest()


def x64(path):
    with path.open("rb") as src:
        assert src.read(2) == b"MZ", path
        src.seek(60)
        src.seek(struct.unpack("<I", src.read(4))[0])
        assert src.read(6) == b"PE\0\0\x64\x86", path


def native(app, base):
    import httpx
    from pypdf import PdfReader

    env = dict(os.environ, LOCALAPPDATA=str(base / "Local"), RESUME_DATA_DIR=str(base / "原有 data"))
    env.pop("WEBRESUME_SHARED", None)
    env.pop("WEBRESUME_CWD", None)
    runtime = [app / "runtime/python.exe", "-X", "utf8", "-B", app / "desktop.py"]

    def cli(*args):
        return subprocess.check_output([*runtime, *args], cwd=base, env=env, encoding="utf-8", timeout=70).strip()

    assert cli("--version") == json.loads((ROOT / "package.json").read_text())["version"]
    doc = json.loads(cli("resume", "import", ROOT / "docs/examples/resume-zh.md", "--capture", "--json"))
    assert json.loads(cli("library", "list", "--json"))
    source = env.pop("RESUME_DATA_DIR")
    location = base / "Local/Web Resume/location.txt"
    location.parent.mkdir(parents=True, exist_ok=True)
    location.write_text(source, encoding="utf-8")
    assert cli("--data-dir") == source
    assert subprocess.check_output([app / "webresume.cmd", "--data-dir"], env=env, cwd=base,
                                   encoding="utf-8").strip() == source
    with subprocess.Popen([*runtime, "--desktop", "--existing"], env=env, cwd=base,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as worker:
        try:
            startup = json.loads(worker.stdout.readline())
            with httpx.Client(base_url=startup["origin"], trust_env=False, timeout=65) as client:
                assert client.get("/api/resumes").status_code == 403
                client.cookies.set("webresume", startup["token"])
                assert client.get("/").status_code == 200
                assert client.get("/api/settings").json()["shared"]
                assert client.get("/api/resumes").json()[0]["title"] == doc["title"]
                result = client.post("/api/resumes/" + doc["id"] + "/export/pdf")
                assert result.content.startswith(b"%PDF-"), result.content[:180]
        finally:
            worker.stdin.close()
            assert worker.wait(timeout=20) == 0
    pdf = json.loads(cli("resume", "export", doc["id"], "--format", "pdf", "--json"))
    assert len(PdfReader(pdf["path"]).pages) >= 1
    assert Path(source, "resumes.sqlite3").is_file()
    print("Windows 资料库、内置 CLI、桌面服务、会话隔离、PDF 与退出验证通过。")


def verify(setup):
    x64(setup)
    base = Path(tempfile.mkdtemp(prefix="WR-")).resolve()
    app = base / "中文 App"
    args = [setup, "--extract", app]
    if os.name != "nt":
        args.insert(0, "mono")
    subprocess.run(args, check=True, timeout=150)
    for filename in ["Web Resume.exe", "WebView2Loader.dll", "runtime/python.exe",
                     "runtime/Lib/site-packages/playwright/driver/node.exe", "chromium/chrome-headless-shell.exe"]:
        x64(app / filename)
    for name in ["webresume.cmd", "desktop.py", "frontend/dist/index.html", "backend/app/main.py",
                 "runtime/python312.zip", "chromium/LICENSE.headless_shell", "Microsoft.Web.WebView2.WinForms.dll"]:
        assert (app / name).is_file(), name
    source = setup.parent / "app"
    if source.is_dir():
        def hashes(root):
            return {p.relative_to(root): digest(p) for p in root.rglob("*") if p.is_file()}
        assert hashes(source) == hashes(app), "安装包与构建目录不一致"
    assert not any(p.name in {"location.txt", ".env", "uploads", "backups"} or
                   p.suffix in {".sqlite3", ".db", ".docx", ".pdf"} for p in app.rglob("*"))
    print("Windows x64 安装包解压和内容检查通过。")
    if os.name == "nt":
        native(app, base)
    else:
        print("当前不是 Windows，未测试 Windows 原生运行。")


if __name__ == "__main__":
    verify(Path(sys.argv[1]).resolve())
