import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Previewer } from "pagedjs";
import { makePageStylesheet } from "../printLayout";
import type { ResumeDocument } from "../types";
import { ResumePreview } from "./ResumePreview";

type Props = {
  document: ResumeDocument;
  zoom?: number;
  onPageCount?: (count: number) => void;
  onReady?: () => void;
  onError?: (message: string) => void;
};

function release(previewer: Previewer) {
  // Paged.js 在 head 内注入全局样式，并为每页创建 ResizeObserver。
  // 只释放这一轮创建的资源，不能清空仍在展示的上一版样式。
  previewer.chunker.removePages();
  if (previewer.polisher.styleEl) previewer.polisher.destroy();
}

async function loadStylesheet() {
  const response = await fetch("/print.css");
  if (!response.ok) throw new Error("无法加载打印样式");
  return { [new URL("/print.css", window.location.href).href]: await response.text() };
}

export async function waitForImages(container: HTMLElement) {
  const images = Array.from(container.querySelectorAll("img"));
  await Promise.all(
    images.map(
      (image) =>
        new Promise<void>((resolve) => {
          // 已经失败的图片同样是 complete，不会再次派发 error 事件。
          if (image.complete) {
            resolve();
            return;
          }
          const done = () => {
            image.removeEventListener("load", done);
            image.removeEventListener("error", done);
            resolve();
          };
          image.addEventListener("load", done, { once: true });
          image.addEventListener("error", done, { once: true });
        }).then(async () => {
          if ("decode" in image && image.naturalWidth > 0) {
            await image.decode().catch(() => undefined);
          }
        }),
    ),
  );
  await new Promise<void>((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => resolve());
    });
  });
}

export function PagedPreview({ document, zoom = 1, onPageCount, onReady, onError }: Props) {
  const sourceRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const current = useRef<Previewer | null>(null);
  const sheet = useRef<Record<string, string> | null>(null);
  const queue = useRef(Promise.resolve());
  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { id, title, language, sections, appearance, profile } = document;

  useEffect(() => () => {
    if (current.current) release(current.current);
    current.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    setRendering(true);
    setError("");
    onPageCount?.(0);
    async function paginate() {
      if (cancelled) return;
      const stagedTarget = window.document.createElement("div");
      Object.assign(stagedTarget.style, {
        position: "fixed",
        left: "-100000px",
        top: "0",
        width: "794px",
        visibility: "hidden",
        pointerEvents: "none",
      });
      let pending: Previewer | null = null;
      try {
        const [{ Previewer }, styles] = await Promise.all([
          import("pagedjs"), sheet.current ?? loadStylesheet(),
        ]);
        sheet.current = styles;
        if (cancelled || !sourceRef.current || !targetRef.current) return;
        window.document.body.appendChild(stagedTarget);
        pending = new Previewer();
        const densityStylesheet = {
          [new URL("/resume-density.css", window.location.href).href]:
            makePageStylesheet(appearance),
        };
        const flow = await pending.preview(
          sourceRef.current.innerHTML,
          [styles, densityStylesheet],
          stagedTarget,
        );
        if (cancelled) return;
        if (!flow.total) throw new Error("未生成页面");
        await waitForImages(stagedTarget);
        if (cancelled || !targetRef.current) return;
        targetRef.current.replaceChildren(...stagedTarget.childNodes);
        if (current.current) release(current.current);
        current.current = pending;
        pending = null;
        const photos = targetRef.current.querySelectorAll("img");
        if (profile.photo_url && (!photos.length || Array.from(photos).some(img => !img.naturalWidth))) {
          const message = "照片未能加载。请重试，或在「基本信息」中替换或去掉照片后再导出。";
          setError(message);
          onError?.(message);
          return;
        }
        onPageCount?.(flow.total);
        onReady?.();
      } catch {
        if (cancelled) return;
        const message = "排版失败，预览未更新。";
        setError(message);
        onError?.(message);
      } finally {
        if (pending) release(pending);
        stagedTarget.remove();
        if (!cancelled) setRendering(false);
      }
    }
    const timer = window.setTimeout(() => {
      // 同时只允许一次分页，避免不同页边距的样式相互影响。
      queue.current = queue.current.then(paginate);
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // 自动保存只更新 revision 和时间戳，不需要再排一次。
  }, [id, title, language, sections, appearance, profile, attempt, onPageCount, onReady, onError]);

  return (
    <div
      className="paged-preview"
      style={{ "--preview-zoom": String(zoom) } as CSSProperties}
    >
      <div className="paged-source" ref={sourceRef} aria-hidden="true">
        <ResumePreview document={document} />
      </div>
      {rendering && <div className="preview-loading">正在重新排版…</div>}
      {error && <div className="preview-error" role="alert">
        {error}<button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>
          重试排版
        </button>
      </div>}
      <div className="paged-target" ref={targetRef} />
    </div>
  );
}
