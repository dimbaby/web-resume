"""Local CLI. Use the same validation and transactions as the browser, without a daemon."""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import socket
import sys
from pathlib import Path
from urllib.parse import quote

import httpx
import uvicorn

from . import db
from .exchange import clone_sections, group_entries
from .exporter import export_pdf, print_snapshot
from .main import app
from .schemas import ResumeDocument
from .settings import ASSET_DIR, FRONTEND_DIST


def arguments(argv: list[str]):
    parser = argparse.ArgumentParser(prog="webresume", description="本机简历与素材，不需要先启动网页。")
    resources = parser.add_subparsers(dest="resource", required=True)
    for name in ("library", "resume"):
        library = name == "library"
        resource = resources.add_parser(name, help="个人素材" if library else "简历版本")
        commands = resource.add_subparsers(dest="command", required=True)

        def command(verb, help, *, identity=False, revision=False):
            sub = commands.add_parser(verb, help=help, description=help)
            if identity:
                sub.add_argument("id")
            if revision:
                sub.add_argument("--revision", type=int, required=True, help="从 get/list 读取")
            sub.add_argument("--json", action="store_true", help="机器可读输出")
            return sub

        listing = command("list", "列出记录")
        listing.add_argument("--trash", action="store_true")
        listing.add_argument("--language", choices=["zh", "en"])
        if library:
            listing.add_argument("--query", default="")
            listing.add_argument("--kind")
            search = command("search", "全文搜索素材")
            search.add_argument("query")
            search.add_argument("--kind")
            search.add_argument("--language", choices=["zh", "en"])
        command("get", "读取完整记录", identity=True)
        create = command("create", "新建素材" if library else "新建空白或选材简历")
        if library:
            create.add_argument("--file", required=True, help="素材 JSON，- 表示 stdin")
            command("reparse", "重新解析已保存的导入原件，只补入缺少的素材")
        else:
            create.add_argument("--name", required=True)
            create.add_argument("--language", choices=["zh", "en"], default="zh")
            create.add_argument("--entry", action="append", default=[], help="素材 ID，可多次指定")
            create.add_argument("--reuse-profile", action="store_true")
            copy = command("duplicate", "复制为独立版本", identity=True)
            copy.add_argument("--name")
            copy.add_argument("--revision", type=int, help="仅复制指定的当前修订，版本变化时停止")
            rename = command("rename", "重命名", identity=True, revision=True)
            rename.add_argument("--name", required=True)
            save = command("save-item", "把指定经历另存到素材库", identity=True)
            save.add_argument("--item", required=True)
            save.add_argument("--revision", type=int, help="仅从指定的当前修订保存经历，版本变化时停止")
            add = command("add", "向简历中追加独立素材，可按要点 ID 选取部分内容", identity=True, revision=True)
            add.add_argument("--entry", required=True)
            add.add_argument("--bullet", action="append", default=[], help="来源要点 ID，可重复指定")
            target = add.add_mutually_exclusive_group()
            target.add_argument("--section", help="放入目标模块；省略时按分类和名称匹配或新建模块")
            target.add_argument("--item", help="仅将要点追加到目标经历")
            photo = command("photo", "上传照片", identity=True, revision=True)
            photo.add_argument("--file", required=True)
        edit = command("edit", "以 get 的 JSON 修改指定字段，数组整体替换，需 revision", identity=True)
        edit.add_argument("--file", required=True, help="JSON，- 表示 stdin")
        edit.add_argument("--revision", type=int)
        command("delete", "移入回收站", identity=True, revision=True)
        command("restore", "从回收站恢复", identity=True, revision=True)
        load = command("import", "导入 Markdown、DOCX 或交换 JSON")
        load.add_argument("file")
        if library:
            load.add_argument("--language", choices=["zh", "en"])
        else:
            load.add_argument("--capture", action="store_true", help="同时加入素材库")
            load.add_argument("--no-reuse-profile", action="store_true", help="普通 Markdown 不补入最近版本的资料或照片")
        export = command("export", "导出文件（不覆盖已有文件）", identity=not library)
        export.add_argument("--format", choices=["md", "json"] if library else ["pdf", "md", "json"],
                            default="json" if library else "pdf")
        export.add_argument("-o", "--output", help="目标文件；省略时输出正文，PDF 则返回本地路径")
        if library:
            export.add_argument("--language", choices=["zh", "en"], required=True)
        else:
            export.add_argument("--include-profile", action="store_true", help="在交换文件中带上姓名、电话和邮箱")
            export.add_argument("--revision", type=int, help="仅导出指定的当前修订，版本变化时停止")
    return parser.parse_args(argv)


def local_path(value: str) -> Path:
    return Path(os.environ.get("WEBRESUME_CWD", ".")) / Path(value).expanduser()


def read_object(value: str) -> dict:
    data = json.loads(sys.stdin.read() if value == "-" else local_path(value).read_text(encoding="utf-8-sig"))
    if not isinstance(data, dict):
        raise ValueError("需要 JSON 对象。")
    return data


def append_material(doc: dict, args) -> dict:
    entry = db.get_material(args.entry)
    if not entry or entry.language != doc["language"]:
        raise ValueError("没有找到与简历同语言的素材。")
    section = clone_sections(group_entries([entry]))[0].model_dump()
    incoming = section["items"][0]
    if args.bullet:
        index = {b.id: copy for b, copy in zip(entry.item.bullets, incoming["bullets"])}
        if any(key not in index for key in args.bullet):
            raise ValueError("素材中没有指定的要点，请重新获取素材。")
        incoming["bullets"] = [index[key] for key in dict.fromkeys(args.bullet)]
    if args.item:
        target = next((i for s in doc["sections"] for i in s["items"] if i["id"] == args.item), None)
        if not target:
            raise ValueError("目标经历不存在。")
        original = len(target["bullets"])
        for bullet in incoming["bullets"]:
            if not any(b["content"] == bullet["content"] for b in target["bullets"]):
                target["bullets"].append(bullet)
        if original == len(target["bullets"]):
            raise ValueError("没有可追加的新要点。")
    else:
        if args.section:
            dest = next((s for s in doc["sections"] if s["id"] == args.section), None)
            if not dest:
                raise ValueError("目标模块不存在。")
        else:
            dest = next((s for s in doc["sections"]
                         if s["kind"] == section["kind"] and s["title"] == section["title"]), None)
        if dest is None:
            doc["sections"].append(section)
        else:
            def fingerprint(item):
                return {**item, "id": "", "bullets": [b["content"] for b in item["bullets"]]}
            if any(fingerprint(i) == fingerprint(incoming) for i in dest["items"]):
                raise ValueError("目标模块已包含相同经历。")
            dest["items"].append(incoming)
    return doc


def merge_fields(current: dict, patch: dict) -> dict:
    """Only replace supplied values; lists are atomic, not positional patches."""
    result = dict(current)
    for key, value in patch.items():
        if key not in current:
            raise ValueError("未知字段：" + key)
        if isinstance(current[key], dict) and isinstance(value, dict):
            result[key] = merge_fields(current[key], value)
        else:
            result[key] = value
    return result


async def render_pdf(document: ResumeDocument, photo: bytes | None) -> Path:
    if not (FRONTEND_DIST / "index.html").exists():
        raise ValueError("首次导出 PDF 前请执行 npm run build。")
    # Use an ephemeral loopback port, never an unrelated app or data directory on 8000.
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        origin = f"http://127.0.0.1:{sock.getsockname()[1]}"
        server = uvicorn.Server(uvicorn.Config(app, log_level="error", lifespan="off"))
        task = asyncio.create_task(server.serve(sockets=[sock]))
        try:
            while not server.started:
                if task.done():
                    await task
                    raise RuntimeError("无法启动本地打印服务。")
                await asyncio.sleep(.01)
            path, _ = await export_pdf(document, photo_bytes=photo, origin=origin)
            return path
        finally:
            server.should_exit = True
            await task


async def execute(args, client: httpx.AsyncClient):
    library = args.resource == "library"
    base = "/api/library" if library else "/api/resumes"
    action = args.command
    identifier = getattr(args, "id", "")
    if hasattr(args, "id") and (not identifier or identifier in {".", ".."} or "/" in identifier):
        raise ValueError("ID 不合法。")
    path = base + "/" + quote(identifier, safe="")
    language = getattr(args, "language", None)

    async def request(method, url, **kwargs):
        response = await client.request(method, url, **kwargs)
        if not response.is_success:
            detail = response.json().get("detail")
            if isinstance(detail, list):
                detail = "; ".join(f"{e['loc']}: {e['msg']}" for e in detail)
            raise ValueError(f"{response.status_code}: {detail}")
        if not response.content:
            return {"ok": True}
        if action == "export" and url.endswith(("/export", "/exchange")):
            return response.content
        return response.json()

    if action in {"list", "search"}:
        trash = getattr(args, "trash", False)
        if library:
            filters = {k: v for k, v in vars(args).items() if k in ("language", "query", "kind", "trash") and v}
            return await request("GET", base, params=filters)
        rows = await request("GET", "/api/trash" if trash else base)
        return [r for r in rows if not language or r["language"] == language]
    if action == "get":
        return await request("GET", path)
    if action == "create":
        if library:
            return await request("POST", base, json=read_object(args.file))
        entries = []
        for entry_id in dict.fromkeys(args.entry):
            entry = db.get_material(entry_id)
            if not entry or entry.language != language:
                raise ValueError("未找到同语言素材：" + entry_id)
            entries.append(entry)
        return await request("POST", base, json={
            "title": args.name, "language": language, "reuse_profile": args.reuse_profile,
            "sections": [s.model_dump() for s in group_entries(entries)],
        })
    if action == "reparse":
        return await request("POST", base + "/reparse")
    if action == "duplicate":
        return await request("POST", path + "/duplicate", json={"title": args.name, "revision": args.revision})
    if action == "rename":
        return await request("PATCH", path, json={"title": args.name, "revision": args.revision})
    if action in ("add", "save-item"):
        params = {} if args.revision is None else {"revision": args.revision}
        doc = await request("GET", path, params=params)
        if action == "add":
            return await request("PUT", path, json=append_material(doc, args))
        for section in doc["sections"]:
            for item in section["items"]:
                if item["id"] == args.item:
                    return await request("POST", "/api/library", json={
                        "section_kind": section["kind"], "section_title": section["title"],
                        "language": doc["language"], "item": item,
                    })
        raise ValueError("未找到指定经历。")
    if action in ("delete", "restore"):
        method, suffix = ("DELETE", "") if action == "delete" else ("POST", "/restore")
        return await request(method, path + suffix, params={"revision": args.revision})
    if action == "edit":
        current = await request("GET", path)
        changes = read_object(args.file)
        revision = changes.pop("revision", args.revision)
        if revision is None or (args.revision is not None and args.revision != revision):
            raise ValueError("需要唯一的 revision，请先 get 并保留原修订号。")
        keys = ("language", "section_title", "section_kind", "item") if library else (
            "title", "language", "profile", "sections", "appearance", "warnings")
        if current["revision"] != revision:
            raise ValueError("409: 记录已变更，重新 get 后再试。")
        for key, value in changes.items():
            if key not in keys and (key not in current or current[key] != value):
                raise ValueError("未知或不可修改字段：" + key)
        payload = {k: current[k] for k in keys} if library else current
        payload = merge_fields(payload, {key: changes[key] for key in keys if key in changes})
        return await request("PUT", path, json={**payload, "revision": revision})
    if action in ("import", "photo"):
        file = local_path(args.file)
        if file.stat().st_size > 10 * 1024 * 1024:
            raise ValueError("文件超过 10MB。")
        files = {"file": (file.name, file.read_bytes())}
        if action == "photo":
            return await request("POST", path + "/photo", data={"revision": args.revision}, files=files)
        params = ({"language": language} if language else {}) if library else {
            "capture": args.capture, "reuse_profile": not args.no_reuse_profile,
        }
        url = base + "/import" if library else "/api/import"
        return await request("POST", url, files=files, params=params)
    if action == "export":
        output = local_path(args.output) if args.output else None
        revision = {} if library or args.revision is None else {"revision": args.revision}
        if args.format == "pdf":
            from pypdf import PdfReader
            try:
                snapshot, photo = print_snapshot(identifier, args.revision, ASSET_DIR)
            except db.RevisionConflictError as exc:
                raise ValueError(f"409: {exc}") from exc
            except db.ResumeNotFoundError as exc:
                raise ValueError(f"404: {exc}") from exc
            pdf = await render_pdf(snapshot, photo)
            if output:
                with output.open("xb") as f:
                    f.write(pdf.read_bytes())
            return {"path": str(output or pdf), "pages": len(PdfReader(str(pdf)).pages)}
        params = {"language": language} if library else {"include_profile": args.include_profile}
        data = await request("GET", base + "/export" if library else path + "/exchange",
                             params={**params, **revision, "format": args.format})
        if output:
            with output.open("xb") as f:
                f.write(data)
            return {"path": str(output)}
        if args.format == "json":
            return json.loads(data)
        return {"markdown": data.decode()} if args.json else data.decode()
    raise ValueError("未知命令")


async def run(args):
    db.init_db()
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://local") as client:
        return await execute(args, client)


def main():
    args = arguments(sys.argv[1:])
    try:
        result = asyncio.run(run(args))
    except Exception as exc:
        error = str(exc)
        print(json.dumps({"error": error}, ensure_ascii=False) if args.json else error, file=sys.stderr)
        return 1
    if isinstance(result, str):
        print(result, end="")
    else:
        print(json.dumps(result, indent=None if args.json else 2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
