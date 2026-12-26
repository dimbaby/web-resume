import { useEffect, useRef, useState } from "react";
import { FileText } from "lucide-react";
import { api } from "../api";
import type { ResumeDocument, ResumeSummary } from "../types";
import { ResumePreview } from "./ResumePreview";

// 仅缓存正在请求的内容，避免最近编辑区、卡片和 StrictMode 重复读取同一个版本。
const pending = new Map<string, Promise<ResumeDocument>>();

function getThumbnail(id: string, revision: number) {
  const key = id + ":" + revision;
  let request = pending.get(key);
  if (!request) {
    request = api.get(id).then((doc) => ({
      ...doc,
      sections: doc.sections.slice(0, 3).map((section) => ({
        ...section,
        items: section.items.slice(0, 3).map((item) => ({
          ...item, bullets: item.bullets.slice(0, 6),
        })),
      })),
    })).finally(() => pending.delete(key));
    pending.set(key, request);
  }
  return request;
}

export function ResumeThumbnail({ resume }: { resume: ResumeSummary }) {
  const { id, revision } = resume;
  const ref = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<ResumeDocument>();
  useEffect(() => {
    let active = true;
    const load = () => {
      getThumbnail(id, revision).then((doc) => {
        if (active) setPreview(doc);
      }).catch(() => { /* 单张缩略图失败时保留文档图标，仍可打开编辑页。 */ });
    };
    const observer = typeof IntersectionObserver === "undefined" ? null :
      new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        observer?.disconnect();
        load();
      }, { rootMargin: "120px" });
    if (observer && ref.current) observer.observe(ref.current);
    else load();
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [id, revision]);

  return (
    <div ref={ref} className="thumbnail-paper" aria-hidden="true">
      {preview?.id === id && preview.revision === revision
        ? <ResumePreview document={preview} /> : <FileText size={86} />}
    </div>
  );
}
