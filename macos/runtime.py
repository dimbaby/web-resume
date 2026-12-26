"""Private desktop worker and standalone CLI for both installers."""
from __future__ import annotations

import asyncio
from contextlib import closing
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import sys


from backend.app.location import data_directory, tracks_selection


def prepare_data(*, linking=False, require_existing=False):
    from backend.app import backup, settings

    if not settings.DB_PATH.exists():
        if linking or require_existing:
            raise FileNotFoundError("没有找到 resumes.sqlite3，请重新选择原来的 data 文件夹。")
        return
    with closing(sqlite3.connect(settings.DB_PATH.as_uri() + "?mode=ro", uri=True)) as source:
        columns = {row[1] for row in source.execute("PRAGMA table_info(library_entries)")}
        if not source.execute("PRAGMA table_info(resumes)").fetchone():
            raise ValueError("选择的文件夹不包含有效的简历数据库。")
    if linking or not {"managed", "revision", "deleted_at", "language", "updated_at"} <= columns:
        archive = backup.create_full_backup(
            backup_dir=settings.BACKUP_DIR, asset_dir=settings.ASSET_DIR,
            upload_dir=settings.UPLOAD_DIR, before_migration=True,
        )
        backup.validate_full_backup(archive)


async def serve():
    import uvicorn
    from starlette.requests import Request
    from starlette.responses import PlainTextResponse

    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        host = f"127.0.0.1:{sock.getsockname()[1]}"
        origin = "http://" + host
        from backend.app.main import app

        token = secrets.token_hex(32)
        app.state.print_options = {"desktop_session": token, "origin": origin}

        # A random port isn't authentication. Only this window and the print
        # client receive the in-memory session cookie, never a URL or log file.
        async def private_app(scope, receive, send):
            if scope["type"] == "http":
                req = Request(scope)
                if (req.headers.get("host") != host or req.headers.get("origin", origin) != origin
                        or req.cookies.get("webresume") != token):
                    return await PlainTextResponse("Forbidden", 403)(scope, receive, send)
            await app(scope, receive, send)

        server = uvicorn.Server(uvicorn.Config(
            private_app, log_level="error", access_log=False, loop="asyncio",
            http="h11", ws="none", timeout_graceful_shutdown=5,
        ))
        task = asyncio.create_task(server.serve(sockets=[sock]))
        while not server.started:
            if task.done():
                await task
                raise RuntimeError("本地服务启动失败。")
            await asyncio.sleep(.02)
        print(json.dumps({"origin": origin, "token": token}), flush=True)
        # Closing the parent pipe ends the worker even when its window crashes.
        loop = asyncio.get_running_loop()
        if sys.platform == "win32":
            # ProactorEventLoop supports Playwright subprocesses, not add_reader.
            import threading
            def monitor():
                try:
                    os.read(sys.stdin.fileno(), 1)
                finally:
                    if not loop.is_closed():
                        loop.call_soon_threadsafe(setattr, server, "should_exit", True)
            threading.Thread(target=monitor, daemon=True).start()
            await task
            return
        def stop():
            loop.remove_reader(sys.stdin)
            server.should_exit = True
        loop.add_reader(sys.stdin, stop)
        await task


def main():
    os.umask(0o077)
    command = sys.argv[1] if len(sys.argv) > 1 else "--help"
    if command in ("--help", "-h"):
        print("Web Resume · 桌面版 CLI\n"
              "  webresume resume --help\n  webresume library --help\n"
              "  webresume --backup [文件路径]\n  webresume --data-dir\n  webresume --version")
        return 0
    if command == "--version":
        from backend.app.main import app
        print(app.version)
        return 0
    if command not in ("resume", "library", "--desktop", "--backup", "--data-dir", "--workspace"):
        raise ValueError("不支持的命令，请使用 --help。源码版 webresume 的命令不受影响。")
    if command in ("resume", "library") and ({"--help", "-h"} & set(sys.argv)):
        from backend.app import cli
        return cli.main()
    data = data_directory()
    if command == "--data-dir":
        print(data)
        return 0
    if tracks_selection():
        os.environ["WEBRESUME_SHARED"] = "1"
    os.environ["RESUME_DATA_DIR"] = str(data)
    if getattr(sys, "frozen", False):
        resources = Path(sys.executable).resolve().parents[1]
        os.environ["CHROME_PATH"] = str(resources / "chromium/chrome-headless-shell")
    elif sys.platform == "win32":
        os.environ["CHROME_PATH"] = str(Path(__file__).resolve().parent / "chromium/chrome-headless-shell.exe")
    if command == "--workspace":
        from backend.app import workspace
        if len(sys.argv) != 4 or sys.argv[2] not in ("migrate", "switch"):
            raise ValueError("请选择迁移或切换资料库。")
        print(workspace.relocate(Path(sys.argv[3]), migrate=sys.argv[2] == "migrate"))
        return 0
    prepare_data(linking=command == "--desktop" and "--link" in sys.argv,
                 require_existing=command == "--desktop" and "--existing" in sys.argv)
    if command == "--desktop":
        asyncio.run(serve())
    elif command == "--backup":
        from backend.app import maintenance
        sys.argv[1] = "backup"
        maintenance.main()
    else:
        from backend.app import cli
        return cli.main()
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as exc:
        if sys.argv[1:2] == ["--desktop"]:
            print(json.dumps({"error": str(exc)}), flush=True)
        else:
            print(json.dumps({"error": str(exc)}, ensure_ascii=False)
                  if "--json" in sys.argv else str(exc), file=sys.stderr)
        sys.exit(1)
