from __future__ import annotations

from pathlib import Path
from urllib.parse import quote
from uuid import uuid4

from playwright.async_api import Route, async_playwright

from .schemas import ResumeDocument
from .settings import APP_ORIGIN, CHROME_PATH, EXPORT_DIR, ensure_directories


async def export_pdf(
    document: ResumeDocument, *, origin: str = APP_ORIGIN, desktop_session: str = ""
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
