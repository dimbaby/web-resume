import { useCallback, useEffect, useRef, useState } from "react";

export const PREVIEW_ZOOM_MIN = 0.25;
export const PREVIEW_ZOOM_MAX = 1.5;
const PAGE_WIDTH = 210 * 96 / 25.4;

function clamp(value: number) {
  return Math.round(Math.min(PREVIEW_ZOOM_MAX, Math.max(PREVIEW_ZOOM_MIN, value)) * 100) / 100;
}

// 只缩放屏幕上的纸张容器，不修改排版参数或触发重新分页。
export function usePreviewZoom(loadedId?: string) {
  const panelRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const [manual, setManual] = useState<number | null>(null);
  const zoom = manual ?? fit;
  const current = useRef(zoom);
  current.current = zoom;
  const change = useCallback((value: number | ((scale: number) => number)) => {
    const next = clamp(typeof value === "function" ? value(current.current) : value);
    current.current = next;
    setManual(next);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    setManual(null);
    if (!canvas || !loadedId || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (width > 0) setFit(Math.min(1, Math.max(PREVIEW_ZOOM_MIN, Math.floor(100 * (width - 2) / PAGE_WIDTH) / 100)));
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [loadedId]);

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel || !loadedId) return;
    let start = 1;
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      change((value) => value * Math.exp(-event.deltaY * 0.01));
    };
    const gestureStart = (event: Event) => {
      event.preventDefault();
      start = current.current;
    };
    const gesture = (event: Event) => {
      event.preventDefault();
      const scale = (event as Event & { scale?: number }).scale;
      if (typeof scale === "number" && Number.isFinite(scale)) change(start * scale);
    };
    const end = (event: Event) => event.preventDefault();
    panel.addEventListener("wheel", wheel, { passive: false });
    panel.addEventListener("gesturestart", gestureStart, { passive: false });
    panel.addEventListener("gesturechange", gesture, { passive: false });
    panel.addEventListener("gestureend", end, { passive: false });
    return () => {
      panel.removeEventListener("wheel", wheel);
      panel.removeEventListener("gesturestart", gestureStart);
      panel.removeEventListener("gesturechange", gesture);
      panel.removeEventListener("gestureend", end);
    };
  }, [loadedId, change]);

  return { panelRef, canvasRef, zoom, change, autoFit: () => setManual(null), fitting: manual === null };
}
