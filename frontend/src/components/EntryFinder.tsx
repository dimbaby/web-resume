import { useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import type { ResumeItem } from "../types";
import { inlineMarkdownSource } from "../utils";

export type EntryLocation = { itemId: string; fieldId?: string; start?: number; end?: number };

export function EntryFinder({ items, onJump }: {
  items: ResumeItem[];
  onJump: (location: EntryLocation) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState<string>();
  const needle = query.trim().toLowerCase();
  const matches: EntryLocation[] = [];
  if (needle) {
    for (const item of items) {
      const fields = [
        ["item-title-" + item.id, inlineMarkdownSource(item.title, item.title_style)],
        ["item-date-" + item.id, item.date],
        ["item-subtitle-" + item.id, inlineMarkdownSource(item.subtitle, item.subtitle_style)],
        ...item.bullets.map((b) => ["bullet-" + b.id, inlineMarkdownSource(b.content)]),
      ];
      for (const [fieldId, text] of fields) {
        const start = text.toLowerCase().indexOf(needle);
        if (start >= 0) matches.push({ itemId: item.id, fieldId, start, end: start + needle.length });
      }
    }
  }

  const index = matches.findIndex((match) => match.fieldId === current);
  function locate(direction: number) {
    if (!matches.length) return;
    const next = matches[index === -1 && direction < 0 ? matches.length - 1 : (index + direction + matches.length) % matches.length];
    setCurrent(next.fieldId);
    onJump(next);
  }

  return (
    <div className="entry-finder">
      <Search size={15} />
      <input ref={input} value={query} placeholder="定位条目或要点" aria-label="定位条目或要点"
        onChange={(e) => { setQuery(e.target.value); setCurrent(undefined); }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            // Focus moves on keydown. Don't let the same Enter insert a newline at the match.
            e.preventDefault();
            locate(e.shiftKey ? -1 : 1);
          }
          if (e.key === "Escape") setQuery("");
        }} />
      {needle && <>
        <small role="status">{index >= 0 ? `${index + 1}/${matches.length}` : `${matches.length} 处`}</small>
        <button type="button" aria-label="上一个匹配" disabled={!matches.length}
          onMouseDown={(e) => e.preventDefault()} onClick={() => locate(-1)}><ChevronUp size={15} /></button>
        <button type="button" aria-label="下一个匹配" disabled={!matches.length}
          onMouseDown={(e) => e.preventDefault()} onClick={() => locate(1)}><ChevronDown size={15} /></button>
        <button type="button" aria-label="清除定位" onClick={() => { setQuery(""); input.current?.focus(); }}><X size={14} /></button>
      </>}
    </div>
  );
}
