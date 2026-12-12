import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, Layers3 } from "lucide-react";
import type { ResumeItem, ResumeSection } from "../types";
import { plain } from "../utils";

function itemHeading(item: ResumeItem) {
  return plain(item.title).trim() || plain(item.subtitle).trim() ||
    plain(item.bullets[0]?.content ?? []).trim() || "未命名经历";
}

const sectionKey = (id: string) => `section:${id}`;
const itemKey = (id: string) => `item:${id}`;
const bulletKey = (itemId: string, id: string) => `bullet:${itemId}:${id}`;

function itemKeys(item: ResumeItem) {
  return [itemKey(item.id), ...item.bullets.map((bullet) => bulletKey(item.id, bullet.id))];
}

function sectionKeys(section: ResumeSection) {
  return [sectionKey(section.id), ...section.items.flatMap(itemKeys)];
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

export function ImportSelection({ sections, selectedSections, excluded, onChange }: {
  sections: ResumeSection[];
  selectedSections: ResumeSection[];
  excluded: ReadonlySet<string>;
  onChange: (excluded: Set<string>) => void;
}) {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const allKeys = sections.flatMap(sectionKeys);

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

  return (
    <section className="review-section import-selection" aria-labelledby="import-selection-title">
      <div className="panel-title-row">
        <h2 id="import-selection-title"><Layers3 size={19} aria-hidden="true" />选择本版内容</h2>
        {allKeys.length > 0 && (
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
      <p>未勾选的经历和要点仍在个人内容库中，之后可以补回。</p>
      {sections.length === 0 && <p>没有可选的正文内容。</p>}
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
                <button type="button" aria-expanded={moduleOpen} onClick={() => toggleExpanded(moduleKey)}>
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
                          <button type="button" aria-expanded={itemOpen} onClick={() => toggleExpanded(entryKey)}>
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
                        {itemOpen && (
                          <ul className="import-selection-bullets">
                            {item.bullets.length === 0 && <li className="import-selection-empty">此经历没有正文要点。</li>}
                            {item.bullets.map((bullet) => {
                              const key = bulletKey(item.id, bullet.id);
                              return (
                                <li key={bullet.id}>
                                  <label>
                                    <input
                                      type="checkbox"
                                      checked={!excluded.has(key)}
                                      onChange={(event) => toggleSelection([key], event.target.checked, [moduleKey, entryKey])}
                                    />
                                    <span>{plain(bullet.content) || "空要点"}</span>
                                  </label>
                                </li>
                              );
                            })}
                          </ul>
                        )}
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
    </section>
  );
}
