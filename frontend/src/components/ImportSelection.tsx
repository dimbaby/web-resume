import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Layers3, Search, X } from "lucide-react";
import type { ResumeItem, ResumeSection } from "../types";
import { toggleInPlace } from "./toggleInPlace";
import { plain } from "../utils";

function itemHeading(item: ResumeItem) {
  return plain(item.title).trim() || plain(item.subtitle).trim() ||
    plain(item.bullets[0]?.content ?? []).trim() || "未命名经历";
}

export const sectionKey = (id: string) => `section:${id}`;
const itemKey = (id: string) => `item:${id}`;
const bulletKey = (itemId: string, id: string) => `bullet:${itemId}:${id}`;

function itemKeys(item: ResumeItem) {
  return [itemKey(item.id), ...item.bullets.map((bullet) => bulletKey(item.id, bullet.id))];
}

function sectionKeys(section: ResumeSection) {
  return [sectionKey(section.id), ...section.items.flatMap(itemKeys)];
}

export function excludeAll(sections: ResumeSection[]) {
  return new Set(sections.flatMap(sectionKeys));
}

export function selectedImportSections(sections: ResumeSection[], excluded: ReadonlySet<string>) {
  return sections.flatMap((section) => {
    if (excluded.has(sectionKey(section.id))) return [];
    const items = section.items.flatMap((item) => {
      if (excluded.has(itemKey(item.id))) return [];
      const bullets = item.bullets.filter((bullet) => !excluded.has(bulletKey(item.id, bullet.id)));
      if (item.bullets.length && !bullets.length && !item.title.length && !item.subtitle.length && !item.date) {
        return [];
      }
      return [{ ...item, bullets }];
    });
    return items.length || !section.items.length ? [{ ...section, items }] : [];
  });
}

function SelectionCheckbox({ label, keys, selected, excluded, onChange }: {
  label: string;
  keys: string[];
  selected: boolean;
  excluded: ReadonlySet<string>;
  onChange: (checked: boolean) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const all = selected && keys.every((key) => !excluded.has(key));
  const partial = selected && !all;
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = partial;
  }, [partial]);
  return (
    <input
      ref={ref}
      type="checkbox"
      aria-label={label}
      checked={all}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

export function ImportSelection({ sections, selectedSections, excluded, onChange, versionOnly }: {
  sections: ResumeSection[];
  selectedSections: ResumeSection[];
  excluded: ReadonlySet<string>;
  onChange: (excluded: Set<string>) => void;
  versionOnly?: boolean;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const allKeys = sections.flatMap(sectionKeys);
  const matches = needle ? sections.flatMap((section) => (
    section.items.flatMap((item) => {
      const heading = itemHeading(item);
      const entryMatch = [section.title, plain(item.title), plain(item.subtitle), item.date]
        .some((text) => text.toLowerCase().includes(needle));
      const bullets = item.bullets.filter((bullet) => plain(bullet.content).toLowerCase().includes(needle));
      return entryMatch || bullets.length ? [{ section, item, heading, bullets }] : [];
    })
  )) : [];

  function toggleExpanded(key: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleSelection(keys: string[], checked: boolean, parents: string[] = []) {
    const next = new Set(excluded);
    for (const key of keys) {
      if (checked) next.delete(key);
      else next.add(key);
    }
    if (checked) for (const key of parents) next.delete(key);
    onChange(next);
  }

  function renderPoints(moduleKey: string, item: ResumeItem, bullets = item.bullets) {
    return (
      <ul className="import-selection-bullets">
        {bullets.length === 0 && <li className="import-selection-empty">此经历没有正文要点。</li>}
        {bullets.map((bullet) => {
          const key = bulletKey(item.id, bullet.id);
          return (
            <li key={key}>
              <label>
                <input type="checkbox" checked={!excluded.has(key)}
                  onChange={(e) => toggleSelection([key], e.target.checked, [moduleKey, itemKey(item.id)])} />
                <span>{plain(bullet.content) || "空要点"}</span>
              </label>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <section className="review-section import-selection" aria-labelledby="import-selection-title">
      <div className="panel-title-row">
        <h2 id="import-selection-title"><Layers3 size={19} aria-hidden="true" />选择本版内容</h2>
        {allKeys.length > 0 && !needle && (
          <div className="import-selection-actions">
            <button type="button" className="text-button compact" onClick={() => onChange(new Set())}>
              全选
            </button>
            <button type="button" className="text-button compact" onClick={() => onChange(new Set(allKeys))}>
              清空选择
            </button>
          </div>
        )}
      </div>
      <p>{versionOnly ? "本次仅创建简历，不写入素材库。未勾选的内容不会保留在此版本。"
        : "未勾选的经历和要点仍在个人内容库中，之后可以补回。"}</p>
      {sections.length === 0 && <p>没有可选的正文内容。</p>}
      {allKeys.length > 0 && (
        <div className="import-finder">
          <Search size={15} />
          <input data-clear-on-escape aria-label="查找导入内容" placeholder="查找模块、经历或要点" value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing) setQuery("");
            }} />
          {needle && <small role="status">匹配 {matches.length} 段经历</small>}
          {query && <button type="button" aria-label="清除导入搜索" onClick={() => setQuery("")}><X size={16} /></button>}
        </div>
      )}
      {needle ? (
        <ul className="import-selection-tree import-matches">
          {matches.length === 0 && <li className="import-selection-empty">没有匹配内容，已保留原来的选择。</li>}
          {matches.map(({ section, item, heading, bullets }) => {
            const moduleKey = sectionKey(section.id);
            const entryKey = itemKey(item.id);
            const shown = bullets.length ? bullets : item.bullets;
            return (
              <li key={entryKey} className="import-selection-module">
                <div className="import-selection-row">
                  {shown.length === item.bullets.length && <SelectionCheckbox
                    label={`保留整段经历：${heading}`}
                    keys={itemKeys(item)}
                    selected={Boolean(selectedSections.find((s) => s.id === section.id)?.items.some((i) => i.id === item.id))}
                    excluded={excluded}
                    onChange={(checked) => toggleSelection(itemKeys(item), checked, [moduleKey])}
                  />}
                  <span className="import-selection-entry">
                    <strong>{heading}</strong>
                    <small>{[section.title, plain(item.subtitle), item.date].filter(Boolean).join(" · ")}</small>
                  </span>
                  <small>{shown.length < item.bullets.length ? `匹配 ${shown.length} / ` : "整段 "}{item.bullets.length} 条</small>
                </div>
                {renderPoints(moduleKey, item, shown)}
              </li>
            );
          })}
        </ul>
      ) : (
        <ul className="import-selection-tree">
          {sections.map((section) => {
            const moduleKey = sectionKey(section.id);
            const moduleOpen = expanded.has(moduleKey);
            const selectedSection = selectedSections.find((value) => value.id === section.id);
            return (
              <li key={section.id} className="import-selection-module">
                <div className="import-selection-row">
                  <SelectionCheckbox
                    label={`保留模块：${section.title}`}
                    keys={sectionKeys(section)}
                    selected={Boolean(selectedSection)}
                    excluded={excluded}
                    onChange={(checked) => toggleSelection(sectionKeys(section), checked)}
                  />
                  <button type="button" aria-expanded={moduleOpen} onClick={(event) => toggleInPlace(event.currentTarget, () => toggleExpanded(moduleKey))}>
                    {moduleOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                    <strong>{section.title}</strong>
                    <small>{selectedSection?.items.length ?? 0} / {section.items.length} 段</small>
                  </button>
                </div>
                {moduleOpen && (
                  <ul className="import-selection-items">
                    {section.items.map((item) => {
                      const entryKey = itemKey(item.id);
                      const itemOpen = expanded.has(entryKey);
                      const heading = itemHeading(item);
                      const subtitle = plain(item.subtitle).trim();
                      const selectedItem = selectedSection?.items.find((value) => value.id === item.id);
                      return (
                        <li key={item.id}>
                          <div className="import-selection-row">
                            <SelectionCheckbox
                              label={`保留经历：${heading}`}
                              keys={itemKeys(item)}
                              selected={Boolean(selectedItem)}
                              excluded={excluded}
                              onChange={(checked) => toggleSelection(itemKeys(item), checked, [moduleKey])}
                            />
                            <button type="button" aria-expanded={itemOpen} onClick={(event) => toggleInPlace(event.currentTarget, () => toggleExpanded(entryKey))}>
                              {itemOpen ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
                              <span className="import-selection-entry">
                                <strong>{heading}</strong>
                                {(item.date || (subtitle && subtitle !== heading)) && (
                                  <small>{[subtitle !== heading ? subtitle : "", item.date].filter(Boolean).join(" · ")}</small>
                                )}
                              </span>
                              <small>{selectedItem?.bullets.length ?? 0} / {item.bullets.length} 条</small>
                            </button>
                          </div>
                          {itemOpen && renderPoints(moduleKey, item)}
                        </li>
                      );
                    })}
                    {section.items.length === 0 && <li className="import-selection-empty">此模块没有经历。</li>}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
