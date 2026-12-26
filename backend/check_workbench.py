"""在隔离资料库里检查生产前端、CLI、浏览器下载和 PDF。运行 npm run test:browser。"""
from __future__ import annotations

import json
import os
import re
import socket
import subprocess
import sys
import time
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Thread
from zipfile import ZipFile

import httpx
import uvicorn
from PIL import Image
from playwright.sync_api import Page, expect, sync_playwright
from pypdf import PdfReader

from backend.tests.fixtures import SAMPLE_MARKDOWN


@contextmanager
def service(folder: Path):
    # 必须在导入应用前指定数据目录，绝不复用用户已开启的服务或资料库。
    os.environ["RESUME_DATA_DIR"] = str(folder)
    os.environ.pop("WEBRESUME_SHARED", None)
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        origin = f"http://127.0.0.1:{listener.getsockname()[1]}"
        os.environ["APP_ORIGIN"] = origin
        from backend.app import main, settings

        if settings.DATA_DIR != folder or main.db.DB_PATH.parent != folder:
            raise RuntimeError("未能隔离测试资料库，已停止。")
        if not settings.CHROME_PATH or not Path(settings.CHROME_PATH).is_file():
            raise RuntimeError("未找到 Chrome 或 Chromium。请用 CHROME_PATH 指定浏览器可执行文件。")
        server = uvicorn.Server(uvicorn.Config(main.app, log_level="error", loop="asyncio"))
        thread = Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        try:
            deadline = time.monotonic() + 12
            while not server.started:
                if not thread.is_alive() or time.monotonic() > deadline:
                    raise RuntimeError("测试服务未启动。")
                time.sleep(.05)
            with httpx.Client(base_url=origin, timeout=30, trust_env=False) as client:
                path = client.get("/api/settings").raise_for_status().json()["path"]
                if Path(path) != folder:
                    raise RuntimeError("测试资料库校验失败。")
                yield origin, client, settings.CHROME_PATH
        finally:
            server.should_exit = True
            thread.join(15)
            if thread.is_alive():
                raise RuntimeError("测试服务未能正常关闭。")


def button(page: Page, label: str):
    return page.get_by_role("button", name=label, exact=True)


def check_import(page: Page, client: httpx.Client) -> str:
    page.locator('input[accept*=".md"]').set_input_files({
        "name": "sample.md", "mimeType": "text/markdown", "buffer": SAMPLE_MARKDOWN,
    })
    page.get_by_label("保留模块：教育经历").uncheck()
    button(page, "确认并进入编辑").click()
    button(page, "导出 PDF").wait_for()
    path = "/api/resumes/" + page.url.split("/")[-1]
    doc = client.get(path).raise_for_status().json()
    assert not any(section["kind"] == "education" for section in doc["sections"])
    assert client.get("/api/library?kind=education").raise_for_status().json()
    return path


def check_versions(page: Page, client: httpx.Client, path: str):
    for i in range(8):
        client.post(path + "/duplicate", json={"title": f"岗位 {i}"}).raise_for_status()
    requests = []
    page.on("request", lambda request: requests.append(request.url) if "/api/resumes/" in request.url else None)
    button(page, "项目经历").click()
    button(page, "从其他版本选择条目").click()
    page.locator(".content-library-card").first.wait_for()
    assert len(requests) == 1, requests
    button(page, "关闭内容选择").click()


def check_preview(page: Page):
    button(page, "基本信息").click()
    # 只阻断当前预览窗口的请求，后端和随后启动的打印窗口仍然使用真实的本地照片。
    photo = BytesIO()
    Image.new("RGB", (60, 84), "#42648d").save(photo, format="PNG")
    page.route("**/api/assets/*", lambda route: route.fulfill(status=404, body=""))
    page.locator('input[accept*="image/png"]').set_input_files({
        "name": "example.png", "mimeType": "image/png", "buffer": photo.getvalue(),
    })
    expect(page.locator(".preview-error")).to_contain_text("照片未能加载")
    expect(button(page, "预览异常")).to_be_disabled()
    page.unroute("**/api/assets/*")
    button(page, "重试排版").click()
    expect(button(page, "导出 PDF")).to_be_enabled()
    expect(page.locator(".paged-target img").first).to_have_js_property("naturalWidth", 60)
    styles = page.locator("style[data-pagedjs-inserted-styles]")
    initial = styles.count()
    assert initial > 0
    for i in range(4):
        name = f"Example-{i}"
        page.get_by_label("姓名", exact=True).fill(name)
        expect(page.locator(".paged-target .resume-name").first).to_have_text(name)
        expect(styles).to_have_count(initial)
    expect(page.locator(".save-status")).to_have_text("已保存")
    pdf = download_pdf(page)
    assert len(pdf.pages[0].images) > 0
    text = "".join(p.extract_text() for p in pdf.pages)
    assert "Example-3" in text and "model_v2_test" in text


def download_pdf(page: Page) -> PdfReader:
    pages = page.locator(".paged-target .pagedjs_page").count()
    with page.expect_download(timeout=45000) as event:
        button(page, "导出 PDF").click()
    pdf = PdfReader(BytesIO(event.value.path().read_bytes()))
    assert len(pdf.pages) == pages > 0
    assert all(abs(p.mediabox.width - 595) < 2 and abs(p.mediabox.height - 842) < 2 for p in pdf.pages)
    return pdf


def check_conflict(page: Page, client: httpx.Client, path: str):
    doc = client.get(path).raise_for_status().json()
    subprocess.run([
        sys.executable, "-X", "utf8", "-m", "backend.app.cli", "resume", "rename", doc["id"],
        "--name", "CLI 已更新", "--revision", str(doc["revision"]), "--json",
    ], check=True, capture_output=True, timeout=20)
    page.get_by_label("版本名称", exact=True).fill("浏览器草稿")
    page.go_back()
    button(page, "下载草稿").click()
    with page.expect_download() as event:
        button(page, "下载 JSON 草稿").click()
    packet = json.loads(event.value.path().read_bytes())
    assert packet["title"] == "浏览器草稿" and "photo_url" not in packet["profile"]
    button(page, "另存为新版本").click()
    button(page, "确认另存").click()
    expect(page.get_by_role("dialog", name="保留本页修改")).not_to_be_visible()
    expect(page.get_by_label("版本名称", exact=True)).to_have_value("浏览器草稿 - 本地修改")
    assert client.get(path).raise_for_status().json()["title"] == "CLI 已更新"
    button(page, "返回版本库").click()
    button(page, "编辑 浏览器草稿 - 本地修改").wait_for()
    expect(page.locator("style[data-pagedjs-inserted-styles]")).to_have_count(0)


def check_restore(page: Page, client: httpx.Client, path: str):
    with page.expect_download() as event:
        button(page, "备份数据").click()
    archive = event.value.path()
    with ZipFile(archive) as saved:
        assert saved.testzip() is None
        assert "uploads/" + path.split("/")[-1] + ".md" in saved.namelist()
    doc = client.get(path).raise_for_status().json()
    client.patch(path, json={"title": "备份后修改", "revision": doc["revision"]}).raise_for_status()
    page.locator('input[accept*=".zip"]').set_input_files(archive)
    button(page, "开始恢复").click()
    page.get_by_text("恢复前的安全备份：", exact=False).wait_for()
    restored = client.get(path).raise_for_status().json()
    assert restored["title"] == doc["title"] and restored["revision"] > doc["revision"]
    assert client.put(path, json=doc).status_code == 409


def check_separate_import(page: Page, client: httpx.Client, path: str):
    original = client.get(path).raise_for_status().json()
    assert original["profile"]["photo_url"] and original["profile"]["email"]
    materials = client.get("/api/library").raise_for_status().json()
    page.get_by_label("Markdown 不沿用个人信息和照片").check()
    page.get_by_label("仅导入为简历，不加入素材库").check()
    page.locator('input[accept*=".md"]').set_input_files({
        "name": "guest.md", "mimeType": "text/markdown",
        "buffer": ("# Guest B\n[Phone](tel:+44-20-7946-0018)\n## Projects\n" + "\n".join(
            f"**Project {i}** 2024-2025\n- QA{i:03}A Research and design\n- QA{i:03}B Review and iteration"
            for i in range(24)
        )).encode(),
    })
    page.get_by_text("核对导入结果").wait_for()
    button(page, "确认并进入编辑").click()
    button(page, "导出 PDF").wait_for()
    guest = client.get("/api/resumes/" + page.url.split("/")[-1]).raise_for_status().json()
    assert guest["profile"] == {"name": "Guest B", "email": "", "phone": "+442079460018", "photo_url": ""}
    assert client.get("/api/library").raise_for_status().json() == materials
    assert client.get(path).raise_for_status().json() == original


def check_templates(page: Page):
    """用每条要点的唯一标记核对跨页位置，不依赖平台字体或固定分页数。"""
    button(page, "模板排版").click()
    marker = re.compile(r"QA\d{3}[AB]")
    expected = [f"QA{i:03}{letter}" for i in range(24) for letter in "AB"]
    for template, preset, label in (
        ("reference", "standard", "标准"), ("compact", "dense", "单页密集"),
        ("modern", "compact", "紧凑"), ("ats", "dense", "单页密集"), ("elegant", "standard", "标准"),
    ):
        page.get_by_label("模板样式").select_option(template)
        button(page, label).click()
        page.locator(f".paged-target .resume-template-{template}.resume-density-{preset}").first.wait_for()
        expect(button(page, "导出 PDF")).to_be_enabled()
        expect(page.locator(".save-status")).to_have_text("已保存")
        preview = [marker.findall(text) for text in page.locator(".paged-target .pagedjs_page").all_text_contents()]
        assert len(preview) > 1 and [word for words in preview for word in words] == expected, (template, preview)
        pdf = download_pdf(page)
        printed = [marker.findall(sheet.extract_text()) for sheet in pdf.pages]
        assert printed == preview, (template, printed, preview)


def main():
    with TemporaryDirectory(prefix="webresume-smoke-") as root:
        with service(Path(root).resolve() / "isolated") as (origin, client, chrome), sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=chrome, headless=True)
            try:
                page = browser.new_page(viewport={"width": 1360, "height": 820})
                page.set_default_timeout(12000)
                errors = []
                page.on("pageerror", lambda error: errors.append(str(error)))
                page.goto(origin)
                path = check_import(page, client)
                check_versions(page, client, path)
                print("导入预选、素材保留与按需加载：通过")
                check_preview(page)
                print("照片异常与重试、连续编辑、预览与含照片的可搜索 A4 PDF：通过")
                check_conflict(page, client, path)
                print("CLI 冲突、草稿下载与独立另存：通过")
                check_restore(page, client, path)
                print("完整备份、恢复与过期写入保护：通过")
                check_separate_import(page, client, path)
                print("独立导入、个人信息与素材隔离：通过")
                check_templates(page)
                print("5 套模板、3 档密度、英文长简历逐页核对要点与 PDF：通过")
                assert not errors, errors
            finally:
                browser.close()


if __name__ == "__main__":
    main()
