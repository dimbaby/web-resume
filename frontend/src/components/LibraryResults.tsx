import { Check, ChevronDown, ChevronUp, Plus } from "lucide-react";
import { Fragment, useLayoutEffect, useMemo, useRef, useState } from "react";
import { bulletFingerprint, itemFingerprint } from "../contentLibrary";
import { resumeLanguageLabel } from "../resumeLanguage";
import type { LibraryEntry, ResumeBullet, ResumeItem, RichTextSpan } from "../types";
import { clearFoldSpace, toggleInPlace } from "./toggleInPlace";
import { itemHeading, plain } from "../utils";

const VISIBLE_BULLETS = 5;

type Props = {
  entries: LibraryEntry[];
  query: string;
  targetItem?: ResumeItem;
  items: ResumeItem[];
  bulletMode: boolean;
  onlyNew: boolean;
  selected: Map<string, ResumeBullet>;
  onSelect: (bullets: ResumeBullet[], checked: boolean) => void;
  onAddItem: (entry: LibraryEntry) => void;
  onAddBullet: (entry: LibraryEntry, bullet: ResumeBullet) => void;
};

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query) return text;
  const lower = text.toLowerCase();
  const parts = [];
  let start = 0;
  for (let i = lower.indexOf(query); i >= 0; i = lower.indexOf(query, start)) {
    parts.push(text.slice(start, i), <mark key={i}>{text.slice(i, i + query.length)}</mark>);
    start = i + query.length;
  }
  return <>{parts}{text.slice(start)}</>;
}

function LibraryText({ spans, query }: { spans: RichTextSpan[]; query: string }) {
  return spans.map(({ text, bold, italic }, index) => {
    const content = <Highlight text={text} query={query} />;
    const styled = italic ? <em>{content}</em> : content;
    return <Fragment key={index}>{bold ? <strong>{styled}</strong> : styled}</Fragment>;
  });
}

export function LibraryResults({
  entries, query, items, targetItem, bulletMode, onlyNew, selected, onSelect, onAddItem, onAddBullet,
}: Props) {
  const indexPanel = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [expanded, setExpanded] = useState(new Set<string>());
  const [partial, setPartial] = useState(new Map<string, Set<string>>());
  const existingItems = useMemo(() => new Set(items.map(itemFingerprint)), [items]);
  const existingBullets = useMemo(() => new Set(targetItem?.bullets.map(bulletFingerprint)), [targetItem]);
  const [initialBullets] = useState(existingBullets);
  const results = useMemo(() => {
    const matches = entries.flatMap((entry) => {
      const title = itemHeading(entry.item);
      const source = entry.source_resume_title || entry.source_filename || "已导入简历";
      const duplicate = existingItems.has(itemFingerprint(entry.item));
      if (onlyNew && !bulletMode && duplicate) return [];
      const rows = entry.item.bullets.map((bullet, index) => ({
        bullet, index, text: plain(bullet.content).trim(), key: bulletFingerprint(bullet),
      })).filter((row) => !onlyNew || !bulletMode || (row.text && !existingBullets.has(row.key)));
      if (bulletMode && rows.length === 0) return [];
      const hits = query ? rows.filter((row) => row.text.toLowerCase().includes(query)) : [];
      const metadata = [entry.section_title, source, entry.source_filename, title,
        plain(entry.item.subtitle), entry.item.date];
      if (query && !hits.length && !metadata.some((text) => text.toLowerCase().includes(query))) return [];
      const visible = hits.length ? hits : rows;
      const available = bulletMode
        ? visible.filter((row) => row.text && !existingBullets.has(row.key)).length
        : Number(!duplicate);
      const sameTitle = targetItem && plain(targetItem.title).trim() &&
        plain(targetItem.title).trim() === plain(entry.item.title).trim();
      const hasMissing = visible.some((row) => row.text && !initialBullets.has(row.key));
      const priority = sameTitle ? (hasMissing ? 2 : 1) : 0;
      return [{ entry, source, title, available, rows: visible, hits: hits.length, priority }];
    });
    // Keep the original ordering otherwise. Do not shuffle the list after each insertion.
    return matches.sort((a, b) => b.priority - a.priority);
  }, [entries, query, onlyNew, bulletMode, targetItem, existingItems, existingBullets, initialBullets]);

  useLayoutEffect(() => {
    if (list.current) {
      clearFoldSpace(list.current);
      list.current.scrollTop = 0;
    }
    if (indexPanel.current) {
      indexPanel.current.scrollTop = 0;
      indexPanel.current.scrollLeft = 0;
    }
    setActive(0);
  }, [entries, query, onlyNew]);

  const highlighted = Math.min(active, results.length - 1);
  useLayoutEffect(() => {
    const row = indexPanel.current?.querySelector<HTMLElement>("[aria-current]");
    row?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [highlighted]);

  function jump(index: number) {
    const panel = list.current;
    const card = panel?.children[index];
    if (!card || !panel) return;
    clearFoldSpace(panel);
    panel.scrollTop += card.getBoundingClientRect().top - panel.getBoundingClientRect().top;
    setActive(index);
  }

  function followScroll() {
    const panel = list.current;
    if (!panel) return;
    const top = panel.getBoundingClientRect().top;
    const last = panel.scrollHeight - panel.clientHeight - panel.scrollTop < 2;
    const index = last ? results.length - 1 :
      Array.from(panel.children).findIndex((child) => child.getBoundingClientRect().bottom > top + 4);
    if (index >= 0 && index !== active) setActive(index);
  }

  if (!results.length) return (
    <div className="content-library-empty">
      <strong>没有符合条件的内容</strong>
      <span>{onlyNew ? "可以取消「仅看可添加」或调整筛选条件。" : "试试其他关键词、模块或简历语言。"}</span>
    </div>
  );

  return (
    <div className="library-results">
      <nav ref={indexPanel} className="library-index" aria-label="条目索引">
        <div className="library-index-label">匹配条目 <span>{results.length}</span></div>
        {results.map(({ entry, title, source, available, hits }, index) => (
          <button type="button" key={entry.id} aria-current={highlighted === index ? "location" : undefined}
            title={title + " · " + source} onClick={() => jump(index)}>
            <span className="index-meta">
              <span>{entry.section_title}</span>
              {available
                ? <span>{hits ? `匹配 ${hits} 条` : onlyNew && bulletMode ? `${available} 条可加` : `${entry.item.bullets.length} 条要点`}</span>
                : <span>{bulletMode ? "全部已有" : "已添加"}</span>}
            </span>
            <strong>{title}</strong>
            <small>{source}</small>
          </button>
        ))}
      </nav>
      <div className="content-library-list" ref={list} onScroll={followScroll}>
        {results.map(({ entry, title, source, rows, hits }) => {
          const { item, id } = entry;
          const metadata = [item.title.length ? plain(item.subtitle).trim() : "", item.date].filter(Boolean).join(" · ");
          const open = expanded.has(id);
          const visible = open ? rows : rows.slice(0, VISIBLE_BULLETS);
          const choices = partial.get(id);
          const candidate = choices?.size ? {
            ...entry, item: { ...item, bullets: item.bullets.filter((b) => choices.has(b.id)) },
          } : entry;
          const duplicate = !bulletMode && existingItems.has(itemFingerprint(candidate.item));
          const available = visible.filter((row) => row.text && !existingBullets.has(row.key));
          const allChecked = available.every(({ bullet, key }) => bulletMode ? selected.has(key) : choices?.has(bullet.id));

          function toggleDetails() {
            const next = new Set(expanded);
            if (open) next.delete(id);
            else next.add(id);
            setExpanded(next);
          }

          function pick(bullets: ResumeBullet[], checked: boolean) {
            if (bulletMode) return onSelect(bullets, checked);
            const next = new Set(choices);
            for (const bullet of bullets) {
              if (checked) next.add(bullet.id);
              else next.delete(bullet.id);
            }
            setPartial(new Map(partial).set(id, next));
          }
          return (
            <article key={id} className="content-library-card">
              <div className="content-library-card-header">
                <div>
                  <div className="library-card-badges">
                    <span className="library-kind-pill">{entry.section_title}</span>
                    <span className="resume-language-badge">{resumeLanguageLabel(entry.language, true)}</span>
                  </div>
                  <h3><Highlight text={title} query={query} /></h3>
                  {metadata && <p><Highlight text={metadata} query={query} /></p>}
                </div>
                {!bulletMode && (
                  <button type="button" className="primary-button library-add-item"
                    disabled={duplicate} aria-label={`添加条目：${title}`} onClick={() => onAddItem(candidate)}>
                    {duplicate ? <Check size={15} /> : <Plus size={15} />}
                    {duplicate ? "当前模块已有" : choices?.size ? `加入条目 · ${choices.size} 条` : "加入完整条目"}
                  </button>
                )}
              </div>
              {rows.length > 0 && <>
                <div className="library-point-controls">
                  <span>{hits ? `匹配 ${hits} / ${item.bullets.length} 条` :
                    onlyNew && bulletMode ? `可添加 ${rows.length} / ${item.bullets.length} 条` : `${rows.length} 条要点`}</span>
                  {available.length > 0 && (
                    <button type="button" className="text-button compact"
                      onClick={() => pick(available.map((row) => row.bullet), !allChecked)}>
                      {allChecked ? "取消可见" : "全选可见"}
                    </button>
                  )}
                  {!bulletMode && (choices?.size ? (
                    <button type="button" className="text-button compact reset-partial"
                      onClick={() => {
                        const next = new Map(partial);
                        next.delete(id);
                        setPartial(next);
                      }}>恢复完整条目</button>
                  ) : <small>可勾选部分要点</small>)}
                </div>
                <ul className="content-library-bullets" id={`library-bullets-${id}`}>
                  {visible.map(({ bullet, key, text, index }, position) => {
                    const exists = existingBullets.has(key);
                    const checked = bulletMode ? selected.has(key) : choices?.has(bullet.id);
                    return (
                      <Fragment key={bullet.id}>
                        <li className="content-library-bullet">
                          <label>
                            {exists ? <Check size={16} /> : (
                              <input type="checkbox" checked={Boolean(checked)} disabled={!text}
                                aria-label={`选择要点：${text || "空要点"}`}
                                onChange={(event) => pick([bullet], event.target.checked)} />
                            )}
                            <small>{String(index + 1).padStart(2, "0")}</small>
                            <span>{text ? <LibraryText spans={bullet.content} query={query} /> : "空要点"}</span>
                          </label>
                          {bulletMode && (
                            <button type="button" className="text-button compact"
                              aria-label={`添加要点：${text || "空要点"}`}
                              disabled={exists || !text || Boolean(checked)}
                              onClick={() => {
                                onAddBullet(entry, bullet);
                                onSelect([bullet], false);
                              }}>
                              {exists ? "已存在" : checked ? "已选" : <><Plus size={14} />加入</>}
                            </button>
                          )}
                        </li>
                        {position === VISIBLE_BULLETS - 1 && rows.length > VISIBLE_BULLETS && (
                          <li className="library-disclosure-row">
                            <button type="button" className="text-button compact library-bullet-disclosure"
                              aria-expanded={open} aria-controls={`library-bullets-${id}`}
                              onClick={(event) => toggleInPlace(event.currentTarget, toggleDetails)}>
                              {open ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                              {open ? "收起其余要点" : `展开其余 ${rows.length - VISIBLE_BULLETS} 条`}
                            </button>
                          </li>
                        )}
                      </Fragment>
                    );
                  })}
                </ul>
              </>}
              {open && rows.length > VISIBLE_BULLETS && (
                <button type="button" className="text-button compact library-bullet-disclosure"
                  aria-label="从底部收起其余要点"
                  onClick={(event) => {
                    const button = event.currentTarget.closest("article")!.querySelector<HTMLButtonElement>("[aria-expanded]")!;
                    toggleInPlace(button, toggleDetails, { fromBottom: event.currentTarget });
                  }}>
                  <ChevronUp size={15} /> 收起
                </button>
              )}
              <footer className="content-library-source">
                来源：<Highlight text={source} query={query} />
                {entry.source_filename && entry.source_resume_title && <> · <Highlight text={entry.source_filename} query={query} /></>}
              </footer>
            </article>
          );
        })}
      </div>
    </div>
  );
}
