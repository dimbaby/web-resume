import { BookOpen, Check, ChevronDown, ChevronUp, Files, Plus, Search, X } from "lucide-react";
import { Fragment, useEffect, useMemo, useState } from "react";
import { bulletFingerprint, itemFingerprint } from "../contentLibrary";
import { resumeLanguageLabel } from "../resumeLanguage";
import type {
  LibraryEntry,
  ResumeBullet,
  ResumeDocument,
  RichTextSpan,
  SectionKind,
} from "../types";
import { plain } from "../utils";
import { useDialogFocus } from "./useDialogFocus";

export type ContentLibraryTarget =
  | { mode: "item"; sectionId: string }
  | { mode: "bullet"; sectionId: string; itemId: string };

export type ContentSourceMode = "library" | "versions";

type Props = {
  document: ResumeDocument;
  entries: LibraryEntry[];
  versions?: ResumeDocument[];
  sourceMode?: ContentSourceMode;
  target: ContentLibraryTarget;
  loading: boolean;
  error: string;
  notice: string;
  onClose: () => void;
  onRetry: () => void;
  onSourceModeChange: (mode: ContentSourceMode) => void;
  onAddItem: (entry: LibraryEntry) => void;
  onAddBullet: (entry: LibraryEntry, bullet: ResumeBullet) => void;
};

const KIND_OPTIONS: Array<{ value: SectionKind | "all"; label: string }> = [
  { value: "all", label: "全部模块" },
  { value: "education", label: "教育经历" },
  { value: "experience", label: "实习 / 工作" },
  { value: "project", label: "项目经历" },
  { value: "skills", label: "技能" },
  { value: "awards", label: "奖项" },
  { value: "campus", label: "校园经历" },
  { value: "custom", label: "自定义模块" },
  { value: "unresolved", label: "待确认内容" },
];
const VISIBLE_BULLETS = 5;

function entrySearchText(entry: LibraryEntry) {
  return [
    entry.section_title,
    entry.source_resume_title,
    entry.source_filename,
    plain(entry.item.title),
    plain(entry.item.subtitle),
    entry.item.date,
    ...entry.item.bullets.map((bullet) => plain(bullet.content)),
  ]
    .join("\n")
    .toLocaleLowerCase();
}

function LibraryText({ spans }: { spans: RichTextSpan[] }) {
  return spans.map(({ text, bold, italic }, index) => (
    <Fragment key={index}>
      {bold && italic ? <strong><em>{text}</em></strong> :
        bold ? <strong>{text}</strong> : italic ? <em>{text}</em> : text}
    </Fragment>
  ));
}

export function ContentLibraryDialog({
  document,
  entries,
  versions = [],
  sourceMode = "library",
  target,
  loading,
  error,
  notice,
  onClose,
  onRetry,
  onSourceModeChange,
  onAddItem,
  onAddBullet,
}: Props) {
  const targetSection = document.sections.find((section) => section.id === target.sectionId);
  const targetItem =
    target.mode === "bullet"
      ? targetSection?.items.find((item) => item.id === target.itemId)
      : undefined;
  const initialKind =
    targetSection?.kind && targetSection.kind !== "custom" ? targetSection.kind : "all";
  const [showOtherLanguages, setShowOtherLanguages] = useState(false);
  const [expandedEntries, setExpandedEntries] = useState<Set<string>>(() => new Set());
  const dialogRef = useDialogFocus<HTMLElement>(onClose);
  const otherVersions = useMemo(
    () => versions.filter((version) => version.id !== document.id),
    [document.id, versions],
  );
  const availableVersions = useMemo(
    () =>
      otherVersions.filter(
        (version) => showOtherLanguages || version.language === document.language,
      ),
    [document.language, otherVersions, showOtherLanguages],
  );
  const versionEntries = useMemo(
    () =>
      availableVersions.flatMap((version) =>
        version.sections.flatMap((section) =>
          section.items.map((item) => ({
            id: `version-${version.id}-${section.id}-${item.id}`,
            section_kind: section.kind,
            section_title: section.title,
            item,
            source_resume_id: version.id,
            source_resume_title: version.title,
            source_filename: version.source.filename,
            language: version.language,
            created_at: version.created_at,
            updated_at: version.updated_at,
          })),
        ),
      ),
    [availableVersions],
  );
  const [selectedVersionId, setSelectedVersionId] = useState(
    availableVersions[0]?.id ?? "",
  );
  const [kind, setKind] = useState<SectionKind | "all">(initialKind);
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase();
  useEffect(() => {
    if (
      !selectedVersionId ||
      !availableVersions.some((version) => version.id === selectedVersionId)
    ) {
      setSelectedVersionId(availableVersions[0]?.id ?? "");
    }
  }, [availableVersions, selectedVersionId]);
  const sourceEntries = useMemo(
    () =>
      sourceMode === "library"
        ? entries.filter(
            (entry) => showOtherLanguages || entry.language === document.language,
          )
        : versionEntries.filter(
            (entry) => entry.source_resume_id === selectedVersionId,
          ),
    [
      document.language,
      entries,
      selectedVersionId,
      showOtherLanguages,
      sourceMode,
      versionEntries,
    ],
  );
  const hasOtherLanguageContent =
    sourceMode === "library"
      ? entries.some((entry) => entry.language !== document.language)
      : otherVersions.some((version) => version.language !== document.language);
  const filteredEntries = useMemo(
    () =>
      sourceEntries.filter((entry) => {
        if (kind !== "all" && entry.section_kind !== kind) return false;
        if (target.mode === "bullet" && entry.item.bullets.length === 0) return false;
        return !normalizedQuery || entrySearchText(entry).includes(normalizedQuery);
      }),
    [kind, normalizedQuery, sourceEntries, target.mode],
  );

  const destination =
    target.mode === "item"
      ? targetSection?.title || "当前模块"
      : plain(targetItem?.title ?? []) || "当前条目";

  function toggleEntryBullets(id: string) {
    setExpandedEntries((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div
      className="modal-backdrop content-library-backdrop"
      role="presentation"
      onMouseDown={onClose}
    >
      <section
        ref={dialogRef}
        className="content-library-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="内容选择"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="content-library-header">
          <div className="content-library-title">
            <span className="content-library-icon">
              {sourceMode === "library" ? <BookOpen size={19} /> : <Files size={19} />}
            </span>
            <div>
              <h2>{sourceMode === "library" ? "个人内容库" : "其他简历版本"}</h2>
              <p title={destination}>
                {target.mode === "item" ? "添加经历到" : "添加要点到"}
                <strong>{destination}</strong>
              </p>
            </div>
          </div>
          <button type="button" className="icon-button subtle" aria-label="关闭内容选择" onClick={onClose}>
            <X size={19} />
          </button>
        </header>

        {target.mode === "bullet" && (
          <div className="content-source-switch" role="group" aria-label="选择内容来源">
            <button
              type="button"
              aria-pressed={sourceMode === "library"}
              onClick={() =>
                sourceMode !== "library" && onSourceModeChange("library")
              }
            >
              <BookOpen size={15} /> 个人内容库
            </button>
            <button
              type="button"
              aria-pressed={sourceMode === "versions"}
              onClick={() =>
                sourceMode !== "versions" && onSourceModeChange("versions")
              }
            >
              <Files size={15} /> 其他简历版本
            </button>
          </div>
        )}

        <div
          className={
            sourceMode === "versions"
              ? "content-library-toolbar with-version-filter"
              : "content-library-toolbar"
          }
        >
          {sourceMode === "versions" && (
            <select
              value={selectedVersionId}
              aria-label="选择简历版本"
              onChange={(event) => setSelectedVersionId(event.target.value)}
            >
              {availableVersions.length === 0 && <option value="">暂无其他版本</option>}
              {availableVersions.map((version) => (
                <option key={version.id} value={version.id}>
                  [{resumeLanguageLabel(version.language, true)}] {version.title}
                </option>
              ))}
            </select>
          )}
          <label className="library-search-field">
            <Search size={15} />
            <input
              data-dialog-initial-focus
              value={query}
              aria-label={
                sourceMode === "library" ? "搜索个人内容库" : "搜索其他简历版本"
              }
              placeholder={
                sourceMode === "library"
                  ? "搜索项目、单位、时间、关键词或来源文件"
                  : "搜索所选版本中的项目、单位、时间或关键词"
              }
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <select
            value={kind}
            aria-label="筛选内容库模块"
            onChange={(event) => setKind(event.target.value as SectionKind | "all")}
          >
            {KIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div className="content-library-status-row">
          <div className="content-library-language-status">
            <span>{loading ? "正在读取…" : `${filteredEntries.length} 个可用条目`}</span>
            <span className={`resume-language-badge language-${document.language}`}>
              当前：{resumeLanguageLabel(document.language, true)}
            </span>
            {hasOtherLanguageContent && (
              <label className="library-language-toggle">
                <input
                  type="checkbox"
                  checked={showOtherLanguages}
                  onChange={(event) => setShowOtherLanguages(event.target.checked)}
                />
                显示其他语言内容
              </label>
            )}
          </div>
        </div>

        {error && (
          <div className="content-library-error" role="alert">
            <span>{error}</span>
            <button type="button" className="text-button compact" onClick={onRetry}>
              重试
            </button>
          </div>
        )}
        {notice && (
          <div className="content-library-notice" role="status" aria-live="polite">
            {notice}
          </div>
        )}

        <div className="content-library-list" key={[sourceMode, selectedVersionId, kind, normalizedQuery].join(":")}>
          {!loading &&
            !error &&
            sourceMode === "versions" &&
            availableVersions.length === 0 && (
              <div className="content-library-empty">
                <Files size={24} />
                <strong>
                  {otherVersions.length > 0
                    ? `没有其他${resumeLanguageLabel(document.language, true)}简历版本`
                    : "没有其他简历版本"}
                </strong>
                <span>
                  {otherVersions.length > 0
                    ? "当前只显示同语言版本；也可以勾选“显示其他语言内容”。"
                    : "可以先在版本库复制一份简历，再从版本间选择内容。"}
                </span>
              </div>
            )}
          {!loading && !error && filteredEntries.length === 0 && (
            sourceMode !== "versions" || availableVersions.length > 0 ? (
              <div className="content-library-empty">
                <BookOpen size={24} />
                <strong>没有符合条件的内容</strong>
                <span>
                  {hasOtherLanguageContent && !showOtherLanguages
                    ? "当前只显示同语言内容；也可以勾选“显示其他语言内容”。"
                    : "可以清除搜索、切换模块，或选择其他简历版本。"}
                </span>
              </div>
            ) : null
          )}
          {filteredEntries.map((entry) => {
            const title = plain(entry.item.title).trim() || plain(entry.item.subtitle).trim() ||
              plain(entry.item.bullets[0]?.content ?? []).trim().slice(0, 44) || "未命名条目";
            const metadata = [
              entry.item.title.length ? plain(entry.item.subtitle).trim() : "",
              entry.item.date,
            ].filter(Boolean).join(" · ");
            const expanded = expandedEntries.has(entry.id);
            const hiddenCount = entry.item.bullets.length - VISIBLE_BULLETS;
            const visibleBullets = expanded ? entry.item.bullets : entry.item.bullets.slice(0, VISIBLE_BULLETS);
            const matchInHiddenBullets = !expanded && normalizedQuery &&
              entry.item.bullets.slice(VISIBLE_BULLETS).some((bullet) =>
                plain(bullet.content).toLocaleLowerCase().includes(normalizedQuery),
              );
            const duplicateItem =
              target.mode === "item" &&
              Boolean(
                targetSection?.items.some(
                  (item) => itemFingerprint(item) === itemFingerprint(entry.item),
                ),
              );
            return (
              <article className="content-library-card" key={entry.id}>
                <div className="content-library-card-header">
                  <div>
                    <div className="library-card-badges">
                      <span className="library-kind-pill">{entry.section_title}</span>
                      <span className={`resume-language-badge language-${entry.language}`}>
                        {resumeLanguageLabel(entry.language, true)}
                      </span>
                    </div>
                    <h3>{title}</h3>
                    {metadata && <p>{metadata}</p>}
                  </div>
                  {target.mode === "item" && (
                    <button
                      type="button"
                      className="secondary-button library-add-item"
                      aria-label={`添加条目：${title}`}
                      disabled={duplicateItem}
                      onClick={() => onAddItem(entry)}
                    >
                      {duplicateItem ? <Check size={15} /> : <Plus size={15} />}
                      {duplicateItem ? "当前模块已有" : "加入条目"}
                    </button>
                  )}
                </div>

                {entry.item.bullets.length > 0 && (
                  <ul className="content-library-bullets" id={`library-bullets-${entry.id}`}>
                    {visibleBullets.map((bullet) => {
                      const bulletText = plain(bullet.content).trim();
                      const duplicateBullet = Boolean(
                        targetItem?.bullets.some(
                          (value) => bulletFingerprint(value) === bulletFingerprint(bullet),
                        ),
                      );
                      return (
                        <li className="content-library-bullet" key={bullet.id}>
                          <span>{bulletText ? <LibraryText spans={bullet.content} /> : "空要点"}</span>
                          {target.mode === "bullet" && (
                            <button
                              type="button"
                              className="text-button compact"
                              aria-label={`添加要点：${bulletText || "空要点"}`}
                              disabled={duplicateBullet || !bulletText}
                              onClick={() => onAddBullet(entry, bullet)}
                            >
                              {duplicateBullet ? <Check size={13} /> : <Plus size={13} />}
                              {duplicateBullet ? "已存在" : "加入"}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
                {hiddenCount > 0 && (
                  <button
                    type="button"
                    className="text-button compact library-bullet-disclosure"
                    aria-expanded={expanded}
                    aria-controls={`library-bullets-${entry.id}`}
                    onClick={() => toggleEntryBullets(entry.id)}
                  >
                    {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    {expanded ? "收起其余要点" : `展开其余 ${hiddenCount} 条`}
                    {matchInHiddenBullets && <small>含搜索匹配</small>}
                  </button>
                )}
                <footer className="content-library-source">
                  来源：{entry.source_resume_title || entry.source_filename || "已导入简历"}
                  {entry.source_filename && entry.source_resume_title
                    ? ` · ${entry.source_filename}`
                    : ""}
                </footer>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
