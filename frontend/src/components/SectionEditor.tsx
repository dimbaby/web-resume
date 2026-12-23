import { useLayoutEffect, useState, type ReactNode } from "react";
import {
  BookOpen,
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  ChevronsUp,
  Files,
  List,
  Plus,
  Trash2,
} from "lucide-react";
import type { ResumeBullet, ResumeItem, ResumeSection, TextStyle } from "../types";
import {
  inlineMarkdownSource,
  parseInlineMarkdown,
  itemHeading,
  styleRichText,
  uid,
} from "../utils";
import { EntryFinder, type EntryLocation } from "./EntryFinder";
import { toggleInPlace } from "./toggleInPlace";
import { SortableList } from "./SortableList";

type Props = {
  section: ResumeSection;
  handle?: ReactNode;
  jump?: EntryLocation;
  onItemFocus?: (itemId: string) => void;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  onChange: (section: ResumeSection) => void;
  onDeleteSection: () => void;
  onDeleteItem: (itemId: string) => void;
  onDeleteBullet: (itemId: string, bulletId: string) => void;
  onOpenItemLibrary: () => void;
  onOpenBulletLibrary: (itemId: string) => void;
  onOpenItemVersions: () => void;
  onSaveItem?: (item: ResumeItem) => void;
};

export function emptyItem(): ResumeItem {
  return {
    id: uid(),
    title: [],
    subtitle: [],
    title_style: { bold: true, italic: false },
    subtitle_style: { bold: false, italic: true },
    date: "",
    bullets: [],
  };
}

function emptyBullet(): ResumeBullet {
  return { id: uid(), content: [] };
}

export function ItemFields({ item, updateItem, addBullet, onDeleteBullet, onOpenBulletLibrary, children }: {
  item: ResumeItem;
  updateItem: (item: ResumeItem) => void;
  addBullet: (item: ResumeItem) => void;
  onDeleteBullet: Props["onDeleteBullet"];
  onOpenBulletLibrary?: Props["onOpenBulletLibrary"];
  children?: ReactNode;
}) {
  const titleStyle = item.title_style ?? { bold: true, italic: false };
  const subtitleStyle = item.subtitle_style ?? { bold: false, italic: true };
  const itemTitle = itemHeading(item);
  const titleInputId = `item-title-${item.id}`;
  const dateInputId = `item-date-${item.id}`;
  const subtitleInputId = `item-subtitle-${item.id}`;

  function renderBullet(item: ResumeItem, bullet: ResumeBullet, bulletHandle: ReactNode) {
    return (
      <div className="bullet-editor">
        {bulletHandle}
        <textarea
          id={`bullet-${bullet.id}`}
          value={inlineMarkdownSource(bullet.content)}
          rows={2}
          aria-label="描述要点"
          placeholder="输入成果或职责，支持 **加粗** / *斜体*"
          onChange={(event) =>
            updateItem({
              ...item,
              bullets: item.bullets.map((value) =>
                value.id === bullet.id
                  ? {
                      ...value,
                      content: parseInlineMarkdown(event.target.value),
                    }
                  : value,
              ),
            })
          }
        />
        <button
          type="button"
          className="icon-button danger subtle"
          aria-label="删除要点"
          onClick={() => onDeleteBullet(item.id, bullet.id)}
        >
          <Trash2 size={15} />
        </button>
      </div>
    );
  }

  function renderInlineStyleControls(
    label: string,
    style: TextStyle,
    onChange: (style: TextStyle) => void,
  ) {
    return (
      <div className="inline-format-controls" role="group" aria-label={`${label}字体格式`}>
        <button
          type="button"
          className="format-toggle-button"
          aria-label={`${label}加粗`}
          aria-pressed={style.bold}
          title={`${style.bold ? "取消" : "启用"}${label}加粗`}
          onClick={() => onChange({ ...style, bold: !style.bold })}
        >
          <strong aria-hidden="true">B</strong>
        </button>
        <button
          type="button"
          className="format-toggle-button"
          aria-label={`${label}斜体`}
          aria-pressed={style.italic}
          title={`${style.italic ? "取消" : "启用"}${label}斜体`}
          onClick={() => onChange({ ...style, italic: !style.italic })}
        >
          <em aria-hidden="true">I</em>
        </button>
      </div>
    );
  }

  return (
    <div className="item-editor-body">
      <div className="field-grid two-columns">
        <div className="field-control item-title-control">
          <div className="field-label-row">
            <label className="field-label" htmlFor={titleInputId}>
              名称
            </label>
            {renderInlineStyleControls("主标题", titleStyle, (style) =>
              updateItem({
                ...item,
                title_style: style,
                title: styleRichText(item.title, style),
              }),
            )}
          </div>
          <textarea
            id={titleInputId}
            value={inlineMarkdownSource(item.title, titleStyle)}
            rows={1}
            placeholder="如：车险纯保费建模项目"
            onChange={(event) =>
              updateItem({
                ...item,
                title_style: titleStyle,
                title: parseInlineMarkdown(event.target.value, titleStyle),
              })
            }
          />
        </div>
        <div className="field-control item-date-control">
          <div className="field-label-row">
            <label className="field-label" htmlFor={dateInputId}>
              时间
            </label>
          </div>
          <input
            id={dateInputId}
            value={item.date}
            placeholder="2025.12-2026.01"
            onChange={(event) => updateItem({ ...item, date: event.target.value })}
          />
        </div>
      </div>
      <div className="field-control item-subtitle-control">
        <div className="field-label-row">
          <label className="field-label" htmlFor={subtitleInputId}>
            副标题（单位/角色等）
          </label>
          {renderInlineStyleControls("副标题", subtitleStyle, (style) =>
            updateItem({
              ...item,
              subtitle_style: style,
              subtitle: styleRichText(item.subtitle, style),
            }),
          )}
        </div>
        <textarea
          id={subtitleInputId}
          value={inlineMarkdownSource(item.subtitle, subtitleStyle)}
          rows={1}
          placeholder="如：广义线性模型课程报告"
          onChange={(event) =>
              updateItem({
                ...item,
                subtitle_style: subtitleStyle,
                subtitle: parseInlineMarkdown(
                  event.target.value,
                  subtitleStyle,
                ),
            })
          }
        />
      </div>
      <section
        className="bullet-editor-group"
        aria-label={`${itemTitle}的内容要点`}
      >
        <div className="bullet-group-heading">
          <div>
            <List size={14} aria-hidden="true" />
            <strong>内容要点</strong>
          </div>
          <span className="count-pill" title="支持 Markdown：**加粗** / *斜体*">{item.bullets.length}</span>
          {onOpenBulletLibrary && <button type="button" className="text-button compact" onClick={() => onOpenBulletLibrary(item.id)}>
            <BookOpen size={15} /> 选择已有要点
          </button>}
        </div>
        {item.bullets.length === 0 && (
          <p className="bullet-empty-state">
            {onOpenBulletLibrary ? "当前没有要点，可以新建或从个人库挑选。" : "还没有要点，点击下方按钮新增。"}
          </p>
        )}
        <SortableList
          items={item.bullets}
          className="bullet-list-editor"
          onChange={(bullets) => updateItem({ ...item, bullets })}
          renderItem={(bullet, bulletHandle) =>
            renderBullet(item, bullet, bulletHandle)
          }
        />
        <div className="library-context-actions bullet-library-actions">
          <button
            type="button"
            className="text-button compact hierarchy-action primary"
            onClick={() => addBullet(item)}
          >
            <Plus size={14} /> 新增一条要点
          </button>
          {children}
        </div>
      </section>
    </div>
  );
}

export function SectionEditor({
  section,
  handle,
  jump,
  onItemFocus,
  expanded: controlledExpanded,
  onExpandedChange,
  onChange,
  onDeleteSection,
  onDeleteItem,
  onDeleteBullet,
  onOpenItemLibrary,
  onOpenBulletLibrary,
  onOpenItemVersions,
  onSaveItem,
}: Props) {
  const [localExpanded, setLocalExpanded] = useState(false);
  const expanded = controlledExpanded ?? localExpanded;
  const setExpanded = onExpandedChange ?? setLocalExpanded;
  const [collapsedItemIds, setCollapsedItemIds] = useState<Set<string>>(
    () => new Set(),
  );

  const [destination, setDestination] = useState<EntryLocation>();
  function locate(location: EntryLocation) {
    setCollapsedItemIds((current) => {
      if (!current.has(location.itemId)) return current;
      const next = new Set(current);
      next.delete(location.itemId);
      return next;
    });
    setDestination(location);
  }

  useLayoutEffect(() => {
    if (jump) locate(jump);
  }, [jump]);

  useLayoutEffect(() => {
    if (!destination) return;
    const { itemId, fieldId, start, end } = destination;
    const input = document.getElementById(fieldId ?? `item-title-${itemId}`) as HTMLTextAreaElement | HTMLInputElement | null;
    if (input) {
      input.focus({ preventScroll: true });
      if (start !== undefined && end !== undefined) input.setSelectionRange(start, end);
      const anchor = fieldId ? input : input.closest(".item-editor");
      anchor?.scrollIntoView?.({ block: fieldId ? "center" : "start" });
    }
    setDestination(undefined);
  }, [destination]);

  function addItem() {
    const item = emptyItem();
    onChange({ ...section, items: [...section.items, item] });
    locate({ itemId: item.id });
  }

  function addBullet(item: ResumeItem) {
    const bullet = emptyBullet();
    updateItem({ ...item, bullets: [...item.bullets, bullet] });
    locate({ itemId: item.id, fieldId: "bullet-" + bullet.id });
  }

  function toggleItemCollapsed(itemId: string) {
    setCollapsedItemIds((current) => {
      const next = new Set(current);
      if (next.has(itemId)) {
        next.delete(itemId);
      } else {
        next.add(itemId);
      }
      return next;
    });
  }

  const allItemsCollapsed =
    section.items.length > 0 &&
    section.items.every((item) => collapsedItemIds.has(item.id));

  function toggleAllItemsCollapsed() {
    setCollapsedItemIds((current) => {
      const next = new Set(current);
      for (const item of section.items) {
        if (allItemsCollapsed) {
          next.delete(item.id);
        } else {
          next.add(item.id);
        }
      }
      return next;
    });
  }

  function updateItem(next: ResumeItem) {
    onChange({
      ...section,
      items: section.items.map((item) => (item.id === next.id ? next : item)),
    });
  }

  function renderItem(item: ResumeItem, itemHandle: ReactNode) {
    const itemTitle = itemHeading(item);
    const collapsed = collapsedItemIds.has(item.id);
    return (
      <div className={collapsed ? "item-editor collapsed" : "item-editor"}
        onFocusCapture={() => onItemFocus?.(item.id)}>
        <div className="item-editor-heading">
          {itemHandle}
          <button
            type="button"
            className="item-editor-identity"
            aria-label={`${collapsed ? "展开" : "折叠"}条目：${itemTitle}`}
            aria-expanded={!collapsed}
            title={collapsed ? "展开条目" : "折叠条目，方便拖动排序"}
            onClick={(event) => toggleInPlace(event.currentTarget, () => toggleItemCollapsed(item.id))}
          >
            <span className="item-summary">
              <strong title={itemTitle}>{itemTitle}</strong>
              <small>{[item.date, `${item.bullets.length} 条要点`].filter(Boolean).join(" · ")}</small>
            </span>
            <span className={collapsed ? "item-toggle" : "item-toggle expanded"}>
              {collapsed ? "展开" : "收起"}<ChevronDown size={15} />
            </span>
          </button>
          <button
            type="button"
            className="icon-button danger subtle"
            aria-label="删除条目"
            onClick={() => onDeleteItem(item.id)}
          >
            <Trash2 size={16} />
          </button>
        </div>
        {!collapsed && (
          <ItemFields item={item} updateItem={updateItem} addBullet={addBullet}
            onDeleteBullet={onDeleteBullet} onOpenBulletLibrary={onOpenBulletLibrary}>
            {onSaveItem && (
              <button type="button" className="text-button compact" title="将这段经历或其中的要点保存为独立素材" onClick={() => onSaveItem(item)}>
                <BookOpen size={14} /> 存入素材库
              </button>
            )}
            <button
              type="button"
              className="icon-button inline-collapse-button"
              aria-label={`从底部收起条目：${itemTitle}`}
              title="收起条目"
              onClick={(event) => {
                const header = event.currentTarget.closest(".item-editor")!.querySelector<HTMLButtonElement>(".item-editor-identity")!;
                toggleInPlace(header, () => toggleItemCollapsed(item.id), { fromBottom: event.currentTarget });
              }}
            >
              <ChevronUp size={15} />
            </button>
          </ItemFields>
        )}
      </div>
    );
  }

  return (
    <section className="section-editor">
      <div className="section-editor-heading">
        {handle}
        <button
          type="button"
          className={expanded ? "section-toggle expanded" : "section-toggle"}
          aria-label={expanded ? "收起模块" : "展开模块"}
          aria-expanded={expanded}
          onClick={(event) => toggleInPlace(event.currentTarget, () => setExpanded(!expanded))}
        >
          <ChevronDown size={16} />
        </button>
        <input
          className="section-title-input"
          value={section.title}
          aria-label="模块标题"
          onChange={(event) => onChange({ ...section, title: event.target.value })}
        />
        <button
          type="button"
          className="icon-button danger"
          aria-label="删除模块"
          onClick={onDeleteSection}
        >
          <Trash2 size={16} />
        </button>
      </div>
      {expanded && (
        <div className="section-editor-body">
          <div className="item-list-toolbar">
            <EntryFinder items={section.items} onJump={locate} />
            <button
              type="button"
              className="text-button compact item-collapse-all"
              disabled={section.items.length === 0}
              onClick={(event) => toggleInPlace(event.currentTarget, toggleAllItemsCollapsed, { group: true })}
            >
              {allItemsCollapsed ? (
                <ChevronsDown size={14} />
              ) : (
                <ChevronsUp size={14} />
              )}
              {allItemsCollapsed ? "一键展开全部" : "一键折叠全部"}
            </button>
          </div>
          <div className="section-entry-actions">
            <strong>{section.items.length} 个条目</strong>
            <button type="button" className="text-button compact" onClick={onOpenItemLibrary}
              aria-label="从库中添加条目" title="从库中添加条目"><BookOpen size={15} />内容库</button>
            <button type="button" className="text-button compact" onClick={onOpenItemVersions}
              aria-label="从其他版本选择条目" title="从其他版本选择条目"><Files size={15} />其他版本</button>
            <button type="button" className="primary-button" onClick={addItem}><Plus size={15} />新增条目</button>
          </div>
          <SortableList
            items={section.items}
            className="item-list-editor"
            onChange={(items) => onChange({ ...section, items })}
            renderItem={renderItem}
          />
          <div className="section-library-actions">
            <div className="library-context-actions">
              <button
                type="button"
                className="text-button hierarchy-action primary"
                onClick={addItem}
              >
                <Plus size={15} /> 新增完整条目
              </button>
              <button type="button" className="text-button" onClick={onOpenItemLibrary}>
                <BookOpen size={15} /> 选择已有条目
              </button>
              <button
                type="button"
                className="icon-button inline-collapse-button"
                aria-label="从底部收起模块"
                title="收起模块"
                onClick={(event) => {
                  const header = event.currentTarget.closest(".section-editor")!.querySelector<HTMLButtonElement>(".section-toggle")!;
                  toggleInPlace(header, () => setExpanded(false), { fromBottom: event.currentTarget });
                }}
              >
                <ChevronUp size={15} />
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
