import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { api } from "../api";
import { PagedPreview } from "../components/PagedPreview";
import type { ResumeDocument } from "../types";

export function PrintPage() {
  const { id = "" } = useParams();
  const [document, setDocument] = useState<ResumeDocument | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    window.__RESUME_READY__ = false;
    window.__RESUME_ERROR__ = "";
    setError("");
    api.get(id).then((value) => {
      if (!cancelled) setDocument(value);
    }).catch((reason: Error) => {
      if (cancelled) return;
      window.__RESUME_ERROR__ = reason.message || "读取打印内容失败";
      setError(window.__RESUME_ERROR__);
    });
    return () => { cancelled = true; };
  }, [id]);

  const ready = useCallback(() => {
    window.__RESUME_ERROR__ = "";
    window.__RESUME_READY__ = true;
  }, []);
  const failed = useCallback((message: string) => {
    window.__RESUME_ERROR__ = message;
  }, []);

  if (error) return <div className="print-error">{error}</div>;
  if (!document || document.id !== id) return <div className="print-loading">正在准备打印版…</div>;
  return (
    <main className="print-page">
      <PagedPreview document={document} onReady={ready} onError={failed} />
    </main>
  );
}

