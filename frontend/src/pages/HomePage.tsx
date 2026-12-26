import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MutableRefObject, PropsWithChildren } from "react";
import {
  ArchiveRestore, Files, HardDrive, History, LayoutGrid, List, Search, SquarePen,
  DatabaseBackup, Plus, Library, Settings,
  FileText,
  FolderOpen,
  Pencil,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api, ApiError } from "../api";
import { Brand } from "../components/Brand";
import { ResumeThumbnail } from "../components/ResumeThumbnail";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { NameDialog } from "../components/NameDialog";
import { resumeLanguageLabel } from "../resumeLanguage";
import type { ResumeSummary } from "../types";
import { formatTime } from "../utils";
import { SettingsDialog } from "../components/SettingsDialog";
import { usePreventUnload } from "../components/useDialogFocus";

const CreateDialog = lazy(async () => ({ default: (await import("../components/WorkspaceDialogs")).CreateDialog }));
const MaterialsPanel = lazy(async () => ({ default: (await import("./MaterialsPanel")).MaterialsPanel }));

type ArchivePosition = {
  query: string;
  language: "all" | "zh" | "en";
  view: "grid" | "list";
  scrollTop: number;
};

// 搜索词可能包含个人信息，只在当前窗口返回版本库时使用一次。
const ReturnPosition = createContext<MutableRefObject<ArchivePosition | null> | null>(null);

export function ArchiveNavigation({ children }: PropsWithChildren) {
  const position = useRef<ArchivePosition | null>(null);
  return <ReturnPosition.Provider value={position}>{children}</ReturnPosition.Provider>;
}

export function HomePage() {
  const position = useContext(ReturnPosition);
  const returning = useRef(position?.current);
  const archiveRef = useRef<HTMLElement>(null);
  const requestId = useRef(0);
  const [resumes, setResumes] = useState<ResumeSummary[]>([]);
  const [trash, setTrash] = useState<ResumeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [importing, setImporting] = useState(false);
  const [materials, setMaterials] = useState(false);
  const [settings, setSettings] = useState(false);
  const [creating, setCreating] = useState<"zh" | "en" | null>(null);
  const [versionOnly, setVersionOnly] = useState(false);
  const [skipProfile, setSkipProfile] = useState(false);
  const [restoreEpoch, setRestoreEpoch] = useState(0);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [renameTarget, setRenameTarget] = useState<ResumeSummary | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ResumeSummary | null>(null);
  const [purgeTarget, setPurgeTarget] = useState<ResumeSummary | null>(null);
  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  usePreventUnload(restoring || importing || backingUp);
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreRef = useRef<HTMLInputElement>(null);
  const homeRef = useRef<HTMLElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const home = homeRef.current;
    if (!home) return;
    // 切换编辑页并调整窗口后，部分内嵌浏览器会收到 wheel 却没有滚动。
    // 优先原生滚动；仅在连续两帧位置不变时补偿，不拦截捏合、横向手势或弹窗。
    let frame = 0;
    let pending = 0;
    function wheel(event: WheelEvent) {
      if (event.ctrlKey || event.metaKey || event.shiftKey || event.defaultPrevented ||
          !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY) ||
          !(event.target instanceof Element) || event.target.closest(".modal-backdrop")) return;
      const archive = event.target.closest<HTMLElement>(".archive");
      if (!archive || home?.querySelector(".modal-backdrop")) return;
      const top = archive.scrollTop;
      if (event.deltaY < 0 ? top <= 0 : top + archive.clientHeight >= archive.scrollHeight) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? archive.clientHeight : 1;
      pending += event.deltaY * unit;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (archive.isConnected && archive.scrollTop === top && !home?.querySelector(".modal-backdrop")) {
            archive.scrollTop += pending;
          }
          pending = frame = 0;
        });
      });
    }
    // 必须在浏览器合成滚动前读取 scrollTop，否则正常滚动也会被补偿一次。
    home.addEventListener("wheel", wheel, { passive: false });
    return () => {
      home.removeEventListener("wheel", wheel);
      cancelAnimationFrame(frame);
    };
  }, []);

  async function refreshLibrary(showLoading = false) {
    const request = ++requestId.current;
    if (showLoading) setLoading(true);
    try {
      const [active, deleted] = await Promise.all([api.list(), api.trash()]);
      if (request !== requestId.current) return;
      setResumes(active);
      setTrash(deleted);
      setLoadError("");
    } catch (reason) {
      if (request === requestId.current) {
        setLoadError(reason instanceof Error ? reason.message : "读取版本库失败");
      }
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  }

  useEffect(() => {
    void refreshLibrary(true);
    const onFocus = () => { void refreshLibrary(); };
    window.addEventListener("focus", onFocus);
    return () => {
      requestId.current++;
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  async function importFile(file?: File) {
    if (!file) return;
    setImporting(true);
    setError("");
    try {
      const document = await api.import(file, versionOnly, !skipProfile);
      navigate(`/import/${document.id}`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "导入失败");
    } finally {
      setImporting(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function renameResume(resume: ResumeSummary, title: string) {
    try {
      const saved = await api.rename(resume.id, title, resume.revision);
      requestId.current++;
      setResumes((current) =>
        current.map((value) =>
          value.id === resume.id
            ? {
                ...value,
                title: saved.title,
                revision: saved.revision,
                updated_at: saved.updated_at,
              }
            : value,
        ).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)),
      );
      setRenameTarget(null);
      setError("");
    } catch (reason) {
      if (reason instanceof ApiError && (reason.status === 409 || reason.status === 404)) {
        void refreshLibrary();
        throw new Error("原版本已变更或移除，未覆盖。请复制要保留的名称，取消后重新选择版本。");
      }
      throw reason;
    }
  }

  async function deleteResume(resume: ResumeSummary) {
    try {
      await api.remove(resume.id, resume.revision);
      await refreshLibrary();
      setError("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "删除失败");
    }
  }

  async function restoreResume(resume: ResumeSummary) {
    setError("");
    try {
      await api.restoreResume(resume.id, resume.revision);
      await refreshLibrary();
      setNotice(`已恢复“${resume.title}”。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "恢复失败");
    }
  }

  async function purgeResume(resume: ResumeSummary) {
    setError("");
    try {
      await api.purge(resume.id, resume.revision);
      await refreshLibrary();
      setNotice(`已永久删除“${resume.title}”。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "永久删除失败");
    }
  }

  async function downloadBackup() {
    if (backingUp || restoring) return;
    setBackingUp(true);
    setNotice("");
    setError("");
    try {
      const backup = await api.backup();
      const url = URL.createObjectURL(backup.blob);
      const link = window.document.createElement("a");
      link.href = url;
      link.download = backup.filename;
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice("备份文件已生成。");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "备份失败");
    } finally {
      setBackingUp(false);
    }
  }

  async function restoreBackup(file: File) {
    if (restoring || backingUp) return;
    setRestoring(true);
    setNotice("");
    setError("");
    try {
      const result = await api.restoreBackup(file);
      setRestoreEpoch((epoch) => epoch + 1);
      resetFilters();
      await refreshLibrary(true);
      setNotice("恢复完成，已恢复 " + result.restored_files + " 个附件。" +
        (result.quarantined_files ? "另有 " + result.quarantined_files + " 个原附件已隔离保留。" : "") +
        "恢复前的安全备份：backups/" + result.safety_backup);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "恢复备份失败");
    } finally {
      setRestoring(false);
      setRestoreFile(null);
      if (restoreRef.current) restoreRef.current.value = "";
    }
  }

  const [deleted, setDeleted] = useState(false);
  const [query, setQuery] = useState(returning.current?.query ?? "");
  const [language, setLanguage] = useState<ArchivePosition["language"]>(returning.current?.language ?? "all");
  const [view, setView] = useState<ArchivePosition["view"]>(returning.current?.view ?? "grid");

  useLayoutEffect(() => {
    if (loading || loadError || !returning.current || !archiveRef.current) return;
    archiveRef.current.scrollTop = returning.current.scrollTop;
    returning.current = null;
    if (position) position.current = null;
  }, [loading, loadError, position]);

  function editResume(id: string) {
    if (position) position.current = { query, language, view, scrollTop: archiveRef.current?.scrollTop ?? 0 };
    navigate("/edit/" + id);
  }
  const library = deleted ? trash : resumes;
  const needle = query.trim().toLocaleLowerCase();
  const visible = library.filter((resume) =>
    (language === "all" || resume.language === language) &&
    [resume.title, resume.source_filename].some((text) => text.toLocaleLowerCase().includes(needle)),
  );
  const latest = resumes[0];

  function resetFilters() {
    setQuery("");
    setLanguage("all");
  }

  function openLibrary(showTrash: boolean) {
    setMaterials(false);
    setDeleted(showTrash);
    setNotice("");
    resetFilters();
  }

  return (
    <main className="home-page" ref={homeRef}>
      <aside className="home-sidebar">
        <Brand />
        <nav aria-label="工作空间">
          <span>工作空间</span>
          <button aria-current={!deleted && !materials ? "page" : undefined} onClick={() => openLibrary(false)}>
            <Files size={18} /> 我的简历 <small>{resumes.length}</small>
          </button>
          <button aria-current={materials ? "page" : undefined} onClick={() => {
            setMaterials(true); setNotice(""); setError("");
          }}><Library size={18} /> 素材库</button>
          <button aria-current={deleted && !materials ? "page" : undefined} onClick={() => openLibrary(true)}>
            <Trash2 size={18} /> 回收站 {trash.length > 0 && <small>{trash.length}</small>}
          </button>
        </nav>
        <nav aria-label="数据管理">
          <span>数据管理</span>
          <button disabled={backingUp || restoring} onClick={() => void downloadBackup()}>
            <DatabaseBackup size={18} /> {backingUp ? "正在备份…" : "备份数据"}
          </button>
          <button disabled={importing || backingUp || restoring} onClick={() => restoreRef.current?.click()}>
            <ArchiveRestore size={18} /> 恢复备份
          </button>
          <button data-workspace-settings disabled={importing || restoring || backingUp} onClick={() => setSettings(true)}>
            <Settings size={18} /> 设置
          </button>
        </nav>
        <span className="storage"><HardDrive size={16} /> 本地存储</span>
      </aside>
      <input ref={restoreRef} hidden type="file" accept=".zip,application/zip"
        onChange={(event) => setRestoreFile(event.target.files?.[0] ?? null)} />
      {creating && <Suspense fallback={<div className="modal-backdrop" role="status">正在加载新建窗口…</div>}>
        <CreateDialog initial={creating} fromLibrary={materials || resumes.length > 0}
          onClose={() => setCreating(null)} />
      </Suspense>}
      {settings && <SettingsDialog onClose={() => setSettings(false)} onRestored={() => {
        setRestoreEpoch((value) => value + 1);
        resetFilters();
        setNotice("");
        setError("");
        void refreshLibrary(true);
      }} />}
      {materials ? <Suspense fallback={<section className="archive" role="status">正在加载素材库…</section>}>
        <MaterialsPanel key={restoreEpoch} onCreate={setCreating} message={error || notice} />
      </Suspense> :
      <section ref={archiveRef} className="archive" key={deleted ? "trash" : "resumes"} tabIndex={0}
        aria-label={deleted ? "回收站列表" : "全部简历"}>
        <header className="archive-heading">
          <h1>{deleted ? "回收站" : "我的简历"}</h1>
          <span className="count-pill">{library.length}</span>
          {!deleted && (
            <div className="workspace-actions">
              <button className="secondary-button" disabled={importing} onClick={() => inputRef.current?.click()}
                title="导入 Markdown、DOCX 或 JSON">
                <Upload size={17} /> {importing ? "正在解析…" : "导入简历"}
              </button>
              <button className="primary-button" onClick={() => setCreating(language === "en" ? "en" : "zh")}>
                <Plus size={17} />新建简历</button>
            </div>
          )}
        </header>
        {!deleted && <div className="import-options" role="group" aria-label="导入选项">
          <label className="workspace-check">
            <input type="checkbox" checked={versionOnly} disabled={importing}
              onChange={(e) => setVersionOnly(e.target.checked)} />
            仅导入为简历，不加入素材库
          </label>
          <label className="workspace-check" title="普通 Markdown 缺少姓名、邮箱、电话或照片时保留空白">
            <input type="checkbox" checked={skipProfile} disabled={importing}
              onChange={(e) => setSkipProfile(e.target.checked)} />
            Markdown 不沿用个人信息和照片
          </label>
        </div>}
        <input ref={inputRef} hidden type="file" accept=".md,.markdown,.docx,.json"
          onChange={(event) => importFile(event.target.files?.[0])} />

        {loadError && <div className="error-banner" role="alert">
          {loadError} <button className="text-button compact" disabled={loading}
            onClick={() => void refreshLibrary(!library.length)}>重试</button>
        </div>}
        {error && <div className="error-banner" role="alert">{error}</div>}
        {notice && <div className="notice-banner" role="status">{notice}</div>}

        {!loading && latest && !deleted && !needle && language === "all" && (
          <section className="recent-resume">
            <div>
              <span><History size={16} />最近编辑</span>
              <h2 title={latest.title}>{latest.title}</h2>
              <p>{formatTime(latest.updated_at)} 更新　·　{latest.section_count} 个模块　·　{resumeLanguageLabel(latest.language, true)}</p>
              <button className="primary-button" onClick={() => editResume(latest.id)}>
                <SquarePen size={16} /> 继续编辑
              </button>
            </div>
            <div className="paper-stack">
              <ResumeThumbnail resume={latest} />
            </div>
          </section>
        )}

        {!loading && library.length > 0 && (
          <div className="archive-toolbar">
            <h2>{deleted ? "已删除" : "全部版本"}</h2>
            <div className="language-options" role="group" aria-label="筛选简历语言">
              {(["all", "zh", "en"] as const).map((key) => (
                <button key={key} aria-pressed={key === language} onClick={() => setLanguage(key)}>
                  {{ all: "全部", zh: "中文", en: "英文" }[key]}
                </button>
              ))}
            </div>
            <label className="archive-search">
              <Search size={16} />
              <input type="search" value={query} aria-label="搜索简历" placeholder="搜索简历名称或文件…"
                onChange={(event) => setQuery(event.target.value)} />
            </label>
            {!deleted && (
              <div className="view-switch" role="group" aria-label="切换视图">
                <button aria-pressed={view === "grid"} aria-label="网格视图" title="网格视图" onClick={() => setView("grid")}><LayoutGrid size={17} /></button>
                <button aria-pressed={view === "list"} aria-label="列表视图" title="列表视图" onClick={() => setView("list")}><List size={18} /></button>
              </div>
            )}
          </div>
        )}
        {loading ? (
          <div className="empty-library" role="status">正在读取本地版本库…</div>
        ) : loadError && !library.length ? null : library.length === 0 ? (
          <div className="empty-library">
            {deleted ? <Trash2 size={32} /> : <FolderOpen size={36} />}
            <strong>{deleted ? "回收站为空" : "导入第一份简历"}</strong>
            {!deleted && <>
              <span>支持 Markdown、DOCX 和 JSON。也可以直接新建空白简历或从素材库挑选。</span>
              <button className="primary-button" disabled={importing} onClick={() => inputRef.current?.click()}>选择文件</button>
            </>}
          </div>
        ) : !visible.length ? (
          <div className="empty-library">
            <Search size={30} /><strong>没有找到符合条件的简历</strong>
            <button className="text-button" onClick={resetFilters}>清除筛选</button>
          </div>
        ) : (
          <div className={deleted || view === "list" ? "resume-list" : "resume-grid"}>
            {visible.map((resume) => (
              <article className="resume-card" key={resume.id}>
                {!deleted && (
                  <button className="open-resume" aria-label={"编辑 " + resume.title}
                    onClick={() => editResume(resume.id)} />
                )}
                {!deleted && view === "grid" ? (
                  <div className="resume-cover"><ResumeThumbnail resume={resume} /></div>
                ) : <FileText size={23} />}
                <div className="resume-card-copy">
                  <div className="resume-card-title-row">
                    <h3 title={resume.title}>{resume.title}</h3>
                    <span className="resume-language-badge">{resumeLanguageLabel(resume.language, true)}</span>
                  </div>
                  <span>
                    {deleted ? "移入回收站于 " + formatTime(resume.deleted_at || resume.updated_at) :
                      resume.section_count + " 个模块 · " + formatTime(resume.updated_at) + " 更新"}
                  </span>
                </div>
                {(deleted || view === "list") && <span className="source-filename">{resume.source_filename || "手动创建"}</span>}
                <div className="resume-card-actions">
                  {deleted ? (
                    <button className="icon-button subtle" aria-label={"恢复 " + resume.title} title="恢复" onClick={() => void restoreResume(resume)}>
                      <RotateCcw size={16} />
                    </button>
                  ) : (
                    <button className="icon-button subtle" aria-label={"重命名 " + resume.title} title="重命名" onClick={() => setRenameTarget(resume)}>
                      <Pencil size={15} />
                    </button>
                  )}
                  <button className="icon-button subtle danger" title={deleted ? "永久删除" : "移入回收站"}
                    aria-label={(deleted ? "永久删除 " : "删除 ") + resume.title}
                    onClick={() => deleted ? setPurgeTarget(resume) : setDeleteTarget(resume)}>
                    <Trash2 size={16} />
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>}
      {renameTarget && (
        <NameDialog
          title="重命名简历版本"
          message="建议写明公司、岗位或用途，方便以后快速找到这份版本。"
          initialValue={renameTarget.title}
          confirmLabel="保存名称"
          maxLength={120}
          onCancel={() => setRenameTarget(null)}
          onConfirm={title => renameResume(renameTarget, title)}
        />
      )}
      {deleteTarget && (
        <ConfirmDialog
          title="移入回收站？"
          message={`“${deleteTarget.title}”会从版本库移入回收站，之后仍可恢复。`}
          confirmLabel="移入回收站"
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            const target = deleteTarget;
            setDeleteTarget(null);
            void deleteResume(target);
          }}
        />
      )}
      {purgeTarget && (
        <ConfirmDialog
          title="永久删除这个版本？"
          message={`“${purgeTarget.title}”将无法再从回收站恢复。`}
          confirmLabel="永久删除"
          onCancel={() => setPurgeTarget(null)}
          onConfirm={() => {
            const target = purgeTarget;
            setPurgeTarget(null);
            void purgeResume(target);
          }}
        />
      )}
      {restoreFile && (
        <ConfirmDialog
          title="恢复这份备份？"
          message={"将用「" + restoreFile.name + "」替换当前简历、素材、回收站、照片和原件，不会合并。恢复前会自动备份。请先暂停其他窗口和 Agent 的编辑。"}
          pending={restoring ? "正在校验、备份并恢复资料库，请勿关闭窗口…" : undefined}
          confirmLabel="开始恢复"
          onCancel={() => {
            setRestoreFile(null);
            if (restoreRef.current) restoreRef.current.value = "";
          }}
          onConfirm={() => void restoreBackup(restoreFile)}
        />
      )}

    </main>
  );
}
