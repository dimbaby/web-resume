import { useState, type ReactNode } from "react";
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
  plain,
  styleRichText,
  uid,
} from "../utils";
import { SortableList } from "./SortableList";

type Props = {
  section: ResumeSection;
  handle: ReactNode;
  onChange: (section: ResumeSection) => void;
  onDeleteSection: () => void;
  onDeleteItem: (itemId: string) => void;
  onDeleteBullet: (itemId: string, bulletId: string) => void;
  onOpenItemLibrary: () => void;
  onOpenBulletLibrary: (itemId: string) => void;
  onOpenItemVersions: () => void;
};

function emptyItem(): ResumeItem {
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

export function SectionEditor({
  section,
  handle,
  onChange,
  onDeleteSection,
  onDeleteItem,
  onDeleteBullet,
  onOpenItemLibrary,
  onOpenBulletLibrary,
  onOpenItemVersions,
}: Props) {
  const [expanded, setExpanded] = useState(false);
  const [collapsedItemIds, setCollapsedItemIds] = useState<Set<string>>(
    () => new Set(),
  );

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

  function renderBullet(item: ResumeItem, bullet: ResumeBullet, bulletHandle: ReactNode) {
    return (
      <div className="bullet-editor">
        {bulletHandle}
        <textarea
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

  function renderItem(item: ResumeItem, itemHandle: ReactNode) {
    const titleStyle = item.title_style ?? { bold: true, italic: false };
    const subtitleStyle = item.subtitle_style ?? { bold: false, italic: true };
    const itemTitle = plain(item.title).trim() || plain(item.subtitle).trim() ||
      plain(item.bullets[0]?.content ?? []).trim().slice(0, 44) || "未命名条目";
    const collapsed = collapsedItemIds.has(item.id);
    const titleInputId = `item-title-${item.id}`;
    const dateInputId = `item-date-${item.id}`;
    const subtitleInputId = `item-subtitle-${item.id}`;
    return (
      <div className={collapsed ? "item-editor collapsed" : "item-editor"}>
        <div className="item-editor-heading">
          {itemHandle}
          <div className="item-editor-identity">
            <strong title={itemTitle}>{itemTitle}</strong>
          </div>
          <button
            type="button"
            className={collapsed ? "item-toggle" : "item-toggle expanded"}
            aria-label={`${collapsed ? "展开" : "折叠"}条目：${itemTitle}`}
            aria-expanded={!collapsed}
            title={collapsed ? "展开条目" : "折叠条目，方便拖动排序"}
            onClick={() => toggleItemCollapsed(item.id)}
          >
            <span className="item-toggle-label">
              {collapsed ? "展开" : "收起"}
            </span>
            <ChevronDown size={16} />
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
          <>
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
                  rows={2}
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
                rows={2}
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
                <span title="支持 Markdown：**加粗** / *斜体*">{item.bullets.length} 条</span>
              </div>
              {item.bullets.length === 0 && (
                <p className="bullet-empty-state">
                  当前没有要点，可以新建或从个人库挑选。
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
                  onClick={() =>
                    updateItem({ ...item, bullets: [...item.bullets, emptyBullet()] })
                  }
                >
                  <Plus size={14} /> 新增一条要点
                </button>
                <button
                  type="button"
                  className="text-button compact hierarchy-action library-action-button"
                  onClick={() => onOpenBulletLibrary(item.id)}
                >
                  <BookOpen size={14} /> 选择已有要点
                </button>
                <button
                  type="button"
                  className="icon-button inline-collapse-button"
                  aria-label={`从底部收起条目：${itemTitle}`}
                  title="收起条目"
                  onClick={() => toggleItemCollapsed(item.id)}
                >
                  <ChevronUp size={15} />
                </button>
              </div>
            </section>
          </>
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
          onClick={() => setExpanded((value) => !value)}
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
            <span>{section.items.length} 个完整条目</span>
            <button
              type="button"
              className="text-button compact item-collapse-all"
              disabled={section.items.length === 0}
              onClick={toggleAllItemsCollapsed}
            >
              {allItemsCollapsed ? (
                <ChevronsDown size={14} />
              ) : (
                <ChevronsUp size={14} />
              )}
              {allItemsCollapsed ? "一键展开全部" : "一键折叠全部"}
            </button>
          </div>
          <SortableList
            items={section.items}
            className="item-list-editor"
            onChange={(items) => onChange({ ...section, items })}
            renderItem={renderItem}
          />
          <div className="section-library-actions">
            <div className="section-action-copy">
              <div>
                <strong>添加完整条目</strong>
              </div>
            </div>
            <div className="library-context-actions">
              <button
                type="button"
                className="text-button hierarchy-action primary"
                onClick={() =>
                  onChange({ ...section, items: [...section.items, emptyItem()] })
                }
              >
                <Plus size={15} /> 新增完整条目
              </button>
              <button
                type="button"
                className="text-button hierarchy-action library-action-button"
                onClick={onOpenItemLibrary}
              >
                <BookOpen size={15} /> 从库中添加条目
              </button>
              <button
                type="button"
                className="text-button hierarchy-action version-action-button"
                onClick={onOpenItemVersions}
              >
                <Files size={15} /> 从其他版本选择条目
              </button>
              <button
                type="button"
                className="icon-button inline-collapse-button"
                aria-label="从底部收起模块"
                title="收起模块"
                onClick={() => setExpanded(false)}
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
