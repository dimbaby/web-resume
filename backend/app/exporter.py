from __future__ import annotations

import mimetypes
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit
from uuid import uuid4

from playwright.async_api import Route, async_playwright

from . import db, workspace
from .schemas import ResumeDocument
from .settings import APP_ORIGIN, CHROME_PATH, EXPORT_DIR, ensure_directories


def print_snapshot(resume_id: str, revision: int | None, asset_dir: Path) -> tuple[ResumeDocument, bytes | None]:
    """只在读取同一份文字和照片时持锁，排版期间允许继续编辑。"""
    with workspace.locked(db.DB_PATH.parent):
        document = db.get_resume(resume_id, expected_revision=revision)
        if document is None:
            raise db.ResumeNotFoundError("简历不存在。")
        url = document.profile.photo_url
        if not url or url.startswith("data:image/"):
            return document, None
        prefix = "/api/assets/"
        filename = unquote(urlsplit(url).path.removeprefix(prefix))
        path = asset_dir / filename
        if (not url.startswith(prefix) or not filename or "/" in filename or "\\" in filename
                or ":" in filename or path.is_symlink() or not path.is_file()):
            raise ValueError("照片不可用，请重新上传或去掉照片后再导出。")
        with path.open("rb") as image:
            photo = image.read(10 * 1024 * 1024 + 1)
        if not photo or len(photo) > 10 * 1024 * 1024:
            raise ValueError("照片为空或超过 10MB，请重新上传。")
        return document, photo


async def export_pdf(
    document: ResumeDocument, *, photo_bytes: bytes | None = None,
    origin: str = APP_ORIGIN, desktop_session: str = ""
) -> tuple[Path, str]:
    ensure_directories()
    resume_id = document.id
    output_path = EXPORT_DIR / f"{resume_id}-{uuid4().hex}.pdf"
    if not CHROME_PATH:
        raise RuntimeError("未找到 Google Chrome。请设置 CHROME_PATH 指向可执行文件。")
    chrome = Path(CHROME_PATH)
    if not chrome.exists():
        raise RuntimeError(
            "未找到 Google Chrome。请设置 CHROME_PATH 指向可执行文件。"
        )

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            executable_path=str(chrome),
            headless=True,
            args=["--font-render-hinting=none"],
        )
        page = await browser.new_page(viewport={"width": 1280, "height": 900})
        try:
            # 打印页仍使用与预览相同的组件，只读取本次已核对过的快照。
            # 启动浏览器期间原版本可能已被另一个窗口或本地 CLI 改写。
            async def serve_snapshot(route: Route) -> None:
                await route.fulfill(json=document.model_dump(mode="json"))

            await page.route(f"{origin}/api/resumes/{resume_id}", serve_snapshot)
            if photo_bytes is not None:
                photo_url = document.profile.photo_url
                media_type = mimetypes.guess_type(urlsplit(photo_url).path)[0] or "application/octet-stream"

                async def serve_photo(route: Route) -> None:
                    await route.fulfill(body=photo_bytes, content_type=media_type)

                await page.route(f"{origin}/api/assets/*", serve_photo)
            if desktop_session:
                await page.context.add_cookies([{
                    "name": "webresume", "value": desktop_session, "url": origin + "/",
                    "httpOnly": True, "sameSite": "Strict",
                }])
            await page.goto(
                f"{origin}/print/{resume_id}?export=1",
                wait_until="domcontentloaded",
                timeout=30_000,
            )
            await page.wait_for_function(
                "window.__RESUME_READY__ === true || !!window.__RESUME_ERROR__", timeout=30_000
            )
            error = await page.evaluate("window.__RESUME_ERROR__")
            if error:
                raise RuntimeError(error)
            await page.evaluate(
                """
                async () => {
                  const images = Array.from(document.images);
                  await Promise.all(images.map((image) => {
                    if (image.complete) return Promise.resolve();
                    return new Promise((resolve) => {
                      image.addEventListener("load", resolve, { once: true });
                      image.addEventListener("error", resolve, { once: true });
                    });
                  }));
                  await Promise.all(images.map((image) => {
                    if (image.naturalWidth > 0 && image.decode) {
                      return image.decode().catch(() => undefined);
                    }
                    return Promise.resolve();
                  }));
                  await new Promise((resolve) => requestAnimationFrame(() => {
                    requestAnimationFrame(resolve);
                  }));
                }
                """
            )
            broken_images = await page.evaluate(
                """
                () => Array.from(document.images)
                  .filter((image) => !image.complete || image.naturalWidth === 0)
                  .map((image) => image.currentSrc || image.src || image.getAttribute("src"))
                """
            )
            if broken_images:
                joined = "、".join(str(value) for value in broken_images)
                raise RuntimeError(f"图片未加载完成，已停止导出：{joined}")
            await page.emulate_media(media="print")
            await page.pdf(
                path=str(output_path),
                format="A4",
                print_background=True,
                prefer_css_page_size=True,
                margin={"top": "0", "right": "0", "bottom": "0", "left": "0"},
            )
        finally:
            await browser.close()

    filename = f"{document.title or '简历'}.pdf"
    content_disposition = f"attachment; filename*=UTF-8''{quote(filename)}"
    return output_path, content_disposition
