import { BookOpen, ChevronDown, ChevronUp, Files, Plus, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, ApiError } from "../api";
import { bulletFingerprint } from "../contentLibrary";
import { resumeLanguageLabel } from "../resumeLanguage";
import type {
  LibraryEntry,
  ResumeBullet,
  ResumeDocument,
  ResumeSummary,
  SectionKind,
} from "../types";
import { plain } from "../utils";
import { LibraryResults } from "./LibraryResults";
import { toggleInPlace } from "./toggleInPlace";
import { useDialogFocus } from "./useDialogFocus";

export type ContentLibraryTarget =
  | { mode: "item"; sectionId: string }
  | { mode: "bullet"; sectionId: string; itemId: string };

export type ContentSourceMode = "library" | "versions";

type Props = {
  document: ResumeDocument;
  entries: LibraryEntry[];
  versions?: Pick<ResumeSummary, "id" | "revision" | "title" | "language">[];
  sourceMode?: ContentSourceMode;
  target: ContentLibraryTarget;
  loading: boolean;
  error: string;
  notice: string;
  onClose: () => void;
  onRetry: () => void;
  onSourceModeChange: (mode: ContentSourceMode) => void;
  onAddBullets: (bullets: ResumeBullet[]) => void;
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

function useSelectedVersion(summary?: Pick<ResumeSummary, "id" | "revision">) {
  const [result, setResult] = useState<{ key: string; doc?: ResumeDocument; error?: string }>();
  const id = summary?.id;
  const revision = summary?.revision;
  const key = id + ":" + revision;
  useEffect(() => {
    setResult(undefined);
    if (!id || revision === undefined) return;
    const request = new AbortController();
    api.get(id, { revision, signal: request.signal }).then(doc => {
      if (!request.signal.aborted) setResult({ key, doc });
    }).catch(reason => {
      if (request.signal.aborted) return;
      const error = reason instanceof ApiError && [404, 409].includes(reason.status)
        ? "所选版本已被修改或移除，请重试以更新列表。"
        : "无法读取所选版本，请重试或选择其他版本。";
      setResult({ key, error });
    });
    return () => request.abort();
  }, [id, revision, key]);
  return result?.key === key ? result : undefined;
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
  onAddBullets,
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
  const [selected, setSelected] = useState(new Map<string, ResumeBullet>());
  const [onlyNew, setOnlyNew] = useState(false);
  const [reviewing, setReviewing] = useState(false);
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
  const [selectedVersionId, setSelectedVersionId] = useState("");
  const selectedVersion = sourceMode === "versions" && !loading && !error
    ? availableVersions.find(version => version.id === selectedVersionId) ?? availableVersions[0]
    : undefined;
  const result = useSelectedVersion(selectedVersion);
  const version = result?.doc;
  const busy = loading || (!!selectedVersion && !result);
  const failure = error || result?.error;
  const [kind, setKind] = useState<SectionKind | "all">(initialKind);
  const [query, setQuery] = useState("");
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const sourceEntries = useMemo(() => {
    if (sourceMode === "library") {
      return entries.filter(entry => showOtherLanguages || entry.language === document.language);
    }
    if (!version) return [];
    return version.sections.flatMap(section => section.items.map(item => ({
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
    })));
  }, [document.language, entries, showOtherLanguages, sourceMode, version]);
  const hasOtherLanguageContent =
    sourceMode === "library"
      ? entries.some((entry) => entry.language !== document.language)
      : otherVersions.some((version) => version.language !== document.language);
  const filteredEntries = useMemo(() => sourceEntries.filter((entry) =>
    (kind === "all" || entry.section_kind === kind) &&
    (target.mode === "item" || entry.item.bullets.length > 0)
  ), [sourceEntries, kind, target.mode]);

  function selectBullets(bullets: ResumeBullet[], checked: boolean) {
    const next = new Map(selected);
    for (const bullet of bullets) {
      const key = bulletFingerprint(bullet);
      if (checked) next.set(key, bullet);
      else next.delete(key);
    }
    setSelected(next);
    if (!next.size) setReviewing(false);
  }

  const destination =
    target.mode === "item"
      ? targetSection?.title || "当前模块"
      : plain(targetItem?.title ?? []) || "当前条目";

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
              <h2>{target.mode === "bullet" ? "选择要点" : sourceMode === "library" ? "个人内容库" : "其他简历版本"}</h2>
              <p title={destination}>
                {target.mode === "item" ? "添加经历到" : "添加要点到"}
                <strong>{destination}</strong>
              </p>
            </div>
          </div>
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
          <button type="button" className="icon-button subtle" aria-label="关闭内容选择" onClick={onClose}>
            <X size={19} />
          </button>
        </header>

        <div
          className={
            sourceMode === "versions"
              ? "content-library-toolbar with-version-filter"
              : "content-library-toolbar"
          }
        >
          {sourceMode === "versions" && (
            <select
              value={selectedVersion?.id ?? ""}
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
          <div className="library-search-field">
            <Search size={15} />
            <input
              data-dialog-initial-focus
              data-clear-on-escape
              onKeyDown={event => {
                if (event.key === "Escape" && !event.nativeEvent.isComposing) setQuery("");
              }}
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
            {query && <button type="button" aria-label="清空搜索" onClick={() => setQuery("")}><X size={15} /></button>}
          </div>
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

        <div className="content-library-language-status">
          <span>简历语言：{resumeLanguageLabel(document.language, true)}</span>
          {hasOtherLanguageContent && (
            <label className="library-language-toggle">
              <input type="checkbox" checked={showOtherLanguages}
                onChange={(event) => setShowOtherLanguages(event.target.checked)} />
              显示其他语言内容
            </label>
          )}
          <label className="library-language-toggle">
            <input type="checkbox" checked={onlyNew} onChange={(event) => setOnlyNew(event.target.checked)} />
            仅看可添加
          </label>
        </div>
        {failure && (
          <div className="content-library-error" role="alert">
            <span>{failure}</span>
            <button type="button" className="text-button compact" onClick={onRetry}>
              重试
            </button>
          </div>
        )}
        {busy ? (
          <div className="content-library-empty" role="status">正在读取…</div>
        ) : failure && !filteredEntries.length ? null : sourceMode === "versions" && !availableVersions.length ? (
          <div className="content-library-empty">
            <Files size={24} />
            <strong>{otherVersions.length
              ? `没有其他${resumeLanguageLabel(document.language, true)}简历版本` : "没有其他简历版本"}</strong>
            <span>{otherVersions.length ? "勾选「显示其他语言内容」查看其他版本。" : "可以先在版本库复制一份简历。"}</span>
          </div>
        ) : (
          <LibraryResults
            entries={filteredEntries} query={normalizedQuery} onlyNew={onlyNew}
            items={targetSection?.items ?? []} targetItem={targetItem} bulletMode={target.mode === "bullet"}
            selected={selected} onSelect={selectBullets} onAddItem={onAddItem} onAddBullet={onAddBullet}
          />
        )}
        {reviewing && (
          <ol className="library-selection-review" aria-label="待加入要点">
            {Array.from(selected, ([key, bullet]) => (
              <li key={key}>
                <span>{plain(bullet.content)}</span>
                <button className="icon-button subtle" type="button" aria-label={`取消选择：${plain(bullet.content)}`}
                  onClick={() => selectBullets([bullet], false)}><X size={15} /></button>
              </li>
            ))}
          </ol>
        )}
        <footer className="library-actions">
          {selected.size > 0 ? (
            <>
              <button type="button" className="text-button compact" aria-expanded={reviewing}
                onClick={(event) => {
                  const list = dialogRef.current?.querySelector<HTMLElement>(".content-library-list");
                  toggleInPlace(list ?? event.currentTarget, () => setReviewing(!reviewing));
                }}>已选 {selected.size} 条{reviewing ? <ChevronDown size={16} /> : <ChevronUp size={16} />}</button>
              <button type="button" className="text-button compact" onClick={() => { setSelected(new Map()); setReviewing(false); }}>清空</button>
              <button type="button" className="primary-button" disabled={busy || Boolean(failure)}
                onClick={() => {
                  onAddBullets([...selected.values()]);
                  setReviewing(false);
                  setSelected(new Map());
                }}><Plus size={16} />加入所选 {selected.size} 条</button>
            </>
          ) : (
            <>
              {notice ? <div className="content-library-notice" role="status">{notice}</div> :
                <span>{target.mode === "bullet" ? "勾选可批量加入，按选择顺序排列。" : "加入的是独立副本，不影响原内容。"}</span>}
              <button type="button" className="secondary-button" onClick={onClose}>完成</button>
            </>
          )}
        </footer>
      </section>
    </div>
  );
}
