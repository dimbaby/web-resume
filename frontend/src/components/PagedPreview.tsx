import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Previewer } from "pagedjs";
import { makePageStylesheet } from "../printLayout";
import type { ResumeDocument } from "../types";
import { ResumePreview } from "./ResumePreview";

type Props = {
  document: ResumeDocument;
  zoom?: number;
  onPageCount?: (count: number) => void;
  onReady?: () => void;
};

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

export function PagedPreview({ document, zoom = 1, onPageCount, onReady }: Props) {
  const sourceRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLDivElement>(null);
  const runRef = useRef(0);
  const [rendering, setRendering] = useState(true);

  useEffect(() => {
    const run = ++runRef.current;
    setRendering(true);
    onPageCount?.(0);
    const timer = window.setTimeout(async () => {
      if (!sourceRef.current || !targetRef.current) return;
      const stagedTarget = window.document.createElement("div");
      Object.assign(stagedTarget.style, {
        position: "fixed",
        left: "-100000px",
        top: "0",
        width: "794px",
        visibility: "hidden",
        pointerEvents: "none",
      });
      window.document.body.appendChild(stagedTarget);
      try {
        const previewer = new Previewer();
        const densityStylesheet = {
          [new URL("/resume-density.css", window.location.href).href]:
            makePageStylesheet(document.appearance),
        };
        const flow = await previewer.preview(
          sourceRef.current.innerHTML,
          ["/print.css", densityStylesheet],
          stagedTarget,
        );
        if (run !== runRef.current) return;
        targetRef.current.replaceChildren(...stagedTarget.childNodes);
        await waitForImages(targetRef.current);
        if (run !== runRef.current) return;
        onPageCount?.(flow.total);
        onReady?.();
      } finally {
        stagedTarget.remove();
        if (run === runRef.current) setRendering(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [document, onPageCount, onReady]);

  return (
    <div
      className="paged-preview"
      style={{ "--preview-zoom": String(zoom) } as CSSProperties}
    >
      <div className="paged-source" ref={sourceRef} aria-hidden="true">
        <ResumePreview document={document} />
      </div>
      {rendering && <div className="preview-loading">正在重新排版…</div>}
      <div className="paged-target" ref={targetRef} />
    </div>
  );
}
