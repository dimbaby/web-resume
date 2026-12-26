import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft, AlignLeft, CheckCheck, CircleCheck, Eye, Maximize2, Pencil, SlidersHorizontal,
  Check, FileDown,
  Copy,
  ChevronUp,
  Download,
  ImagePlus,
  Minus,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { useWorkspaceBlocker } from "../components/useWorkspaceBlocker";
import { ApiError, api, type RevisionedResumeDocument } from "../api";
import { appendLibraryBullet, appendLibraryBullets, appendLibraryItem, cloneLibraryItem } from "../contentLibrary";
import { ExportDialog, MaterialDialog } from "../components/WorkspaceDialogs";
import {
  ContentLibraryDialog,
  type ContentSourceMode,
  type ContentLibraryTarget,
} from "../components/ContentLibraryDialog";
import { NameDialog } from "../components/NameDialog";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { downloadDraft } from "../draft";
import { PagedPreview } from "../components/PagedPreview";
import { clearFoldSpace, toggleInPlace } from "../components/toggleInPlace";
import { SectionEditor } from "../components/SectionEditor";
import { Brand } from "../components/Brand";
import { ResumeOutline } from "../components/ResumeOutline";
import { usePreviewZoom, PREVIEW_ZOOM_MIN, PREVIEW_ZOOM_MAX } from "../components/usePreviewZoom";
import {
  DEFAULT_APPEARANCE,
  DENSITY_LIMITS,
  makeDensityPreset,
  normalizeAppearance,
} from "../printLayout";
import { RESUME_LANGUAGE_OPTIONS } from "../resumeLanguage";
import type {
  BulletStyle,
  DensityPreset,
  LibraryEntry,
  Material,
  ResumeBullet,
  ResumeAppearance,
  ResumeDensity,
  ResumeItem,
  ResumeLanguage,
  ResumeSection,
  ResumeSummary,
  TemplateStyle,
} from "../types";
import { plain, uid } from "../utils";

type SaveState = "saved" | "saving" | "error";
type SaveProblem = { kind: "changed" | "missing" | "retry"; message: string };

const PREVIEW_ZOOM_STEP = 0.1;

type UndoAction =
  | { kind: "section"; index: number; section: ResumeSection }
  | { kind: "item"; sectionId: string; index: number; item: ResumeItem }
  | {
      kind: "bullet";
      sectionId: string;
      itemId: string;
      index: number;
      bullet: ResumeBullet;
    }
  | { kind: "photo"; photoUrl: string };

const TEMPLATE_OPTIONS: { value: TemplateStyle; label: string; hint: string }[] = [
  {
    value: "reference",
    label: "参考版",
    hint: "接近经典中文简历版式，中文友好，右上照片。",
  },
  {
    value: "ats",
    label: "ATS 极简",
    hint: "标准单栏、少装饰，适合网申系统读取。",
  },
  {
    value: "modern",
    label: "现代清爽",
    hint: "更轻的分隔线和强调色，适合产品、数据、互联网岗位。",
  },
  {
    value: "compact",
    label: "紧凑单页",
    hint: "字号和间距更紧，适合内容较多时压缩页数。",
  },
  {
    value: "elegant",
    label: "典雅学术",
    hint: "更接近英文 CV/学术简历质感，适合科研或申请场景。",
  },
];

const BULLET_OPTIONS: { value: BulletStyle; label: string }[] = [
  { value: "triangle", label: "三角 ➢" },
  { value: "dot", label: "圆点 •" },
  { value: "dash", label: "短横 -" },
  { value: "square", label: "方块 ▪" },
  { value: "none", label: "无符号" },
];

const DENSITY_OPTIONS: {
  value: Exclude<DensityPreset, "custom">;
  label: string;
  summary: string;
  hint: string;
}[] = [
  {
    value: "standard",
    label: "标准",
    summary: "舒适留白",
    hint: "保留舒适留白，适合内容已经较精简的简历。",
  },
  {
    value: "compact",
    label: "紧凑",
    summary: "优先收间距",
    hint: "优先收紧页边距和段落留白，字号只做小幅调整。",
  },
  {
    value: "dense",
    label: "单页密集",
    summary: "接近安全下限",
    hint: "使用安全下限排版；仍超过一页时应继续精简内容。",
  },
];

function insertAt<T>(values: T[], index: number, value: T) {
  const next = [...values];
  next.splice(Math.min(Math.max(index, 0), next.length), 0, value);
  return next;
}

function restoreUndoAction(document: RevisionedResumeDocument, undo: UndoAction) {
  if (undo.kind === "section") {
    if (document.sections.some((section) => section.id === undo.section.id)) return document;
    return {
      ...document,
      sections: insertAt(document.sections, undo.index, undo.section),
    };
  }
  if (undo.kind === "item") {
    return {
      ...document,
      sections: document.sections.map((section) =>
        section.id === undo.sectionId &&
        !section.items.some((item) => item.id === undo.item.id)
          ? { ...section, items: insertAt(section.items, undo.index, undo.item) }
          : section,
      ),
    };
  }
  if (undo.kind === "bullet") {
    return {
      ...document,
      sections: document.sections.map((section) =>
        section.id === undo.sectionId
          ? {
              ...section,
              items: section.items.map((item) =>
                item.id === undo.itemId &&
                !item.bullets.some((bullet) => bullet.id === undo.bullet.id)
                  ? { ...item, bullets: insertAt(item.bullets, undo.index, undo.bullet) }
                  : item,
              ),
            }
          : section,
      ),
    };
  }
  return {
    ...document,
    profile: { ...document.profile, photo_url: undo.photoUrl },
  };
}

function operationMessage(reason: unknown, fallback: string) {
  if (reason instanceof ApiError && reason.status === 409) {
    return "保存冲突：另一窗口或 CLI 已更新这份简历。本页内容仍保留，未覆盖新版。";
  }
  if (reason instanceof ApiError && reason.status === 404) return "原版本已移除。本页内容仍保留，可以另存。";
  if (reason instanceof TypeError) return "无法连接本地服务。请检查服务是否正在运行。";
  return reason instanceof Error ? reason.message : fallback;
}

export function EditorPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [document, setDocument] = useState<RevisionedResumeDocument | null>(null);
  const [undo, setUndo] = useState<UndoAction | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [previewError, setPreviewError] = useState("");
  const reportPageCount = useCallback((count: number) => {
    setPageCount(count);
    setPreviewError("");
  }, []);
  const { panelRef, canvasRef, zoom: previewZoom, change: changePreviewZoom, autoFit, fitting } =
    usePreviewZoom(document?.id);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeItemId, setActiveItemId] = useState<string>();
  const [jump, setJump] = useState<{ itemId: string }>();
  const [showStyle, setShowStyle] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [loadError, setLoadError] = useState("");
  const [operationError, setOperationError] = useState("");
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [recovery, setRecovery] = useState<"copy" | "reload" | "leave" | "download" | null>(null);
  const [recovering, setRecovering] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  const [material, setMaterial] = useState<Material | null>(null);
  const [added, setAdded] = useState(false);
  const [exchange, setExchange] = useState(false);
  useEffect(() => {
    if (!added) return;
    const timer = window.setTimeout(() => setAdded(false), 2800);
    return () => window.clearTimeout(timer);
  }, [added]);
  const [libraryTarget, setLibraryTarget] = useState<ContentLibraryTarget | null>(null);
  const [libraryEntries, setLibraryEntries] = useState<LibraryEntry[]>([]);
  const [resumeVersions, setResumeVersions] = useState<ResumeSummary[]>([]);
  const [contentSourceMode, setContentSourceMode] =
    useState<ContentSourceMode>("library");
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const [libraryNotice, setLibraryNotice] = useState("");
  const loadedRef = useRef(false);
  const mountedRef = useRef(true);
  const documentRef = useRef<RevisionedResumeDocument | null>(null);
  const dirtyRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const savePromiseRef = useRef<Promise<RevisionedResumeDocument | null> | null>(null);
  const blockingOperationRef = useRef<Promise<void> | null>(null);
  const recoveringRef = useRef(false);
  const problemRef = useRef<SaveProblem | null>(null);
  const newCopyRef = useRef<RevisionedResumeDocument | null>(null);
  const libraryRequestRef = useRef(0);
  const photoRef = useRef<HTMLInputElement>(null);

  function reportProblem(issue: SaveProblem | null) {
    problemRef.current = issue;
    setProblem(issue);
  }

  function handleError(reason: unknown, fallback: string, saving = false) {
    const message = operationMessage(reason, fallback);
    const status = reason instanceof ApiError ? reason.status : 0;
    if (saving || status === 409 || status === 404) {
      reportProblem({ kind: status === 409 ? "changed" : status === 404 ? "missing" : "retry", message });
      setSaveState("error");
      setOperationError("");
    } else if (!problemRef.current) {
      setOperationError(message);
    }
  }

  function hasPendingChanges() {
    return !!(dirtyRef.current || savePromiseRef.current || blockingOperationRef.current || recoveringRef.current);
  }

  // 同时保护工具栏返回、浏览器后退手势以及切换简历的站内跳转。
  const blocker = useWorkspaceBlocker(hasPendingChanges);
  useEffect(() => {
    if (blocker.state !== "blocked") return;
    if (recoveringRef.current || problemRef.current) {
      blocker.reset();
      return;
    }
    let active = true;
    flushSave().then(() => {
      if (!active) return;
      if (hasPendingChanges() || problemRef.current) blocker.reset();
      else blocker.proceed();
    }, () => {
      if (active) blocker.reset();
    });
    return () => { active = false; };
  }, [blocker]);

  useEffect(() => {
    let cancelled = false;
    loadedRef.current = false;
    setSelectedId(null);
    setShowStyle(false);
    setCollapsed(false);
    setLoadError("");
    setOperationError("");
    reportProblem(null);
    setRecovery(null);
    setActiveItemId(undefined);
    setJump(undefined);
    libraryRequestRef.current += 1;
    setLibraryTarget(null);
    const load = async () => {
      dirtyRef.current = false;
      setUndo(null);
      setSaveState("saved");
      try {
        const value = newCopyRef.current?.id === id ? newCopyRef.current : await api.get(id);
        if (cancelled) return;
        newCopyRef.current = null;
        documentRef.current = value;
        setSelectedId(value.warnings.length ? null : value.sections[0]?.id ?? null);
        setDocument(value);
        loadedRef.current = true;
      } catch (reason) {
        if (!cancelled) {
          setLoadError(reason instanceof Error ? reason.message : "读取简历失败");
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    mountedRef.current = true;
    function saveNow() {
      if (recoveringRef.current || (problemRef.current && problemRef.current.kind !== "retry")) return;
      if (dirtyRef.current) void flushSave().catch(() => undefined);
    }
    function shortcut(event: KeyboardEvent) {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey || event.shiftKey ||
          event.isComposing || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      if (!event.repeat && !window.document.querySelector('[aria-modal="true"]')) saveNow();
    }
    const hidden = () => {
      if (window.document.visibilityState === "hidden") saveNow();
    };
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasPendingChanges()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    window.addEventListener("keydown", shortcut);
    window.addEventListener("blur", saveNow);
    window.document.addEventListener("visibilitychange", hidden);
    return () => {
      mountedRef.current = false;
      window.removeEventListener("beforeunload", beforeUnload);
      window.removeEventListener("keydown", shortcut);
      window.removeEventListener("blur", saveNow);
      window.document.removeEventListener("visibilitychange", hidden);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, []);

  function replaceDocument(
    updater:
      | RevisionedResumeDocument
      | ((current: RevisionedResumeDocument) => RevisionedResumeDocument),
    markDirty = true,
  ) {
    const current = documentRef.current;
    if (!current) return;
    const next = typeof updater === "function" ? updater(current) : updater;
    documentRef.current = next;
    if (mountedRef.current) setDocument(next);
    if (!markDirty || !loadedRef.current) return;
    dirtyRef.current = true;
    if (problemRef.current) return;
    setSaveState("saving");
    setOperationError("");
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushSave().catch(() => undefined);
    }, 750);
  }

  async function flushSave(): Promise<RevisionedResumeDocument | null> {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const blockingOperation = blockingOperationRef.current;
    if (blockingOperation) {
      await blockingOperation;
      if (blockingOperationRef.current === blockingOperation) {
        blockingOperationRef.current = null;
      }
      return flushSave();
    }
    const activeSave = savePromiseRef.current;
    if (activeSave) {
      await activeSave;
      return dirtyRef.current ? flushSave() : documentRef.current;
    }
    if (!dirtyRef.current) return documentRef.current;

    const task = (async () => {
      while (dirtyRef.current) {
        const current = documentRef.current;
        if (!current) return null;
        dirtyRef.current = false;
        if (mountedRef.current) setSaveState("saving");
        try {
          const saved = await api.save(structuredClone(current));
          const latest = documentRef.current;
          if (latest?.id === saved.id) {
            const merged = {
              ...latest,
              revision: saved.revision,
              updated_at: saved.updated_at,
            };
            documentRef.current = merged;
            if (mountedRef.current) setDocument(merged);
          }
        } catch (reason) {
          dirtyRef.current = true;
          if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
          if (mountedRef.current) handleError(reason, "保存失败", true);
          throw reason;
        }
      }
      if (mountedRef.current) {
        setSaveState("saved");
        reportProblem(null);
      }
      return documentRef.current;
    })();
    savePromiseRef.current = task;
    try {
      return await task;
    } finally {
      if (savePromiseRef.current === task) savePromiseRef.current = null;
    }
  }

  async function openContentLibrary(
    target: ContentLibraryTarget,
    sourceMode: ContentSourceMode = "library",
  ) {
    const request = ++libraryRequestRef.current;
    setContentSourceMode(sourceMode);
    setLibraryTarget(target);
    setLibraryNotice("");
    setLibraryError("");
    setLibraryEntries([]);
    setResumeVersions([]);
    setLibraryLoading(true);
    try {
      await flushSave();
      if (request !== libraryRequestRef.current) return;
      if (sourceMode === "library") {
        const entries = await api.library();
        if (request === libraryRequestRef.current) setLibraryEntries(entries);
      } else {
        const summaries = await api.list();
        if (request !== libraryRequestRef.current) return;
        setResumeVersions(summaries.filter(summary => summary.id !== id));
      }
    } catch (reason) {
      if (request === libraryRequestRef.current) {
        setLibraryError(operationMessage(reason, "读取可选内容失败"));
      }
    } finally {
      if (request === libraryRequestRef.current) setLibraryLoading(false);
    }
  }

  const closeContentLibrary = useCallback(() => {
    libraryRequestRef.current += 1;
    setLibraryTarget(null);
    setLibraryNotice("");
    setLibraryEntries([]);
    setResumeVersions([]);
  }, []);

  if (loadError) {
    return (
      <main className="center-state">
        <div className="error-banner">{loadError}</div>
        <button type="button" className="text-button" onClick={() => navigate("/")}>
          返回版本库
        </button>
      </main>
    );
  }
  if (!document || document.id !== id) {
    return <main className="center-state">正在打开简历…</main>;
  }
  const currentDocument = document;
  const appearance = normalizeAppearance(document.appearance ?? DEFAULT_APPEARANCE);

  const activeId = selectedId && document.sections.some((section) => section.id === selectedId) ? selectedId : null;

  function selectSection(sectionId: string | null) {
    setSelectedId(sectionId);
    setActiveItemId(undefined);
    setJump(undefined);
    setCollapsed(false);
    setShowStyle(false);
    if (contentRef.current) {
      clearFoldSpace(contentRef.current);
      contentRef.current.scrollTop = 0;
    }
  }

  function addSection() {
    const section: ResumeSection = { id: uid(), kind: "custom", title: "新模块", items: [] };
    replaceDocument((current) => ({ ...current, sections: [...current.sections, section] }));
    selectSection(section.id);
  }

  function updateAppearance(next: Partial<ResumeAppearance>) {
    replaceDocument((current) => ({
      ...current,
      appearance: { ...normalizeAppearance(current.appearance), ...next },
    }));
  }

  function selectTemplate(template: TemplateStyle) {
    replaceDocument((current) => {
      const currentAppearance = normalizeAppearance(current.appearance);
      const preset = currentAppearance.density.preset;
      return {
        ...current,
        appearance: {
          ...currentAppearance,
          template,
          density:
            preset === "custom"
              ? currentAppearance.density
              : makeDensityPreset(template, preset),
        },
      };
    });
  }

  function applyDensityPreset(preset: Exclude<DensityPreset, "custom">) {
    updateAppearance({ density: makeDensityPreset(appearance.template, preset) });
  }

  function updateDensity(next: Partial<ResumeDensity>) {
    replaceDocument((current) => {
      const currentAppearance = normalizeAppearance(current.appearance);
      return {
        ...current,
        appearance: {
          ...currentAppearance,
          density: {
            ...currentAppearance.density,
            ...next,
            preset: "custom",
          },
        },
      };
    });
  }

  function addItemFromLibrary(entry: LibraryEntry) {
    const current = documentRef.current;
    if (!current || libraryTarget?.mode !== "item") return;
    const result = appendLibraryItem(current, libraryTarget.sectionId, entry);
    const title = plain(entry.item.title).trim() || "未命名条目";
    if (!result.added) {
      setLibraryNotice(`“${title}”的相同内容已经在当前模块中。`);
      return;
    }
    replaceDocument(result.document);
    setLibraryNotice(`已加入“${title}”，可以继续选择其他内容。`);
  }

  function addSelectedBullets(bullets: ResumeBullet[]) {
    const current = documentRef.current;
    if (!current || libraryTarget?.mode !== "bullet") return;
    const result = appendLibraryBullets(current, libraryTarget.sectionId, libraryTarget.itemId, bullets);
    if (!result.count) {
      setLibraryNotice("所选要点已经在当前条目中。");
      return;
    }
    replaceDocument(result.document);
    setLibraryNotice(`已补充 ${result.count} 条要点。`);
  }

  function addBulletFromLibrary(entry: LibraryEntry, bullet: ResumeBullet) {
    const current = documentRef.current;
    if (!current || libraryTarget?.mode !== "bullet") return;
    const result = appendLibraryBullet(
      current,
      libraryTarget.sectionId,
      libraryTarget.itemId,
      bullet,
    );
    if (!result.added) {
      setLibraryNotice("相同要点已经在当前条目中。");
      return;
    }
    replaceDocument(result.document);
    const sourceTitle = plain(entry.item.title).trim();
    setLibraryNotice(
      sourceTitle
        ? `已从“${sourceTitle}”补充一条要点。`
        : "已补充一条历史要点。",
    );
  }

  function updateSection(section: ResumeSection) {
    replaceDocument((current) => ({
      ...current,
      sections: current.sections.map((value) => (value.id === section.id ? section : value)),
    }));
  }

  function deleteSection(sectionId: string) {
    const current = documentRef.current;
    const index = current?.sections.findIndex((section) => section.id === sectionId) ?? -1;
    if (!current || index < 0) return;
    setUndo({ kind: "section", index, section: structuredClone(current.sections[index]) });
    replaceDocument({
      ...current,
      sections: current.sections.filter((section) => section.id !== sectionId),
    });
  }

  function deleteItem(sectionId: string, itemId: string) {
    const current = documentRef.current;
    const section = current?.sections.find((value) => value.id === sectionId);
    const index = section?.items.findIndex((item) => item.id === itemId) ?? -1;
    if (!current || !section || index < 0) return;
    setUndo({ kind: "item", sectionId, index, item: structuredClone(section.items[index]) });
    replaceDocument({
      ...current,
      sections: current.sections.map((section) =>
        section.id === sectionId
          ? { ...section, items: section.items.filter((item) => item.id !== itemId) }
          : section,
      ),
    });
  }

  function deleteBullet(sectionId: string, itemId: string, bulletId: string) {
    const current = documentRef.current;
    const item = current?.sections
      .find((section) => section.id === sectionId)
      ?.items.find((value) => value.id === itemId);
    const index = item?.bullets.findIndex((bullet) => bullet.id === bulletId) ?? -1;
    if (!current || !item || index < 0) return;
    setUndo({
      kind: "bullet",
      sectionId,
      itemId,
      index,
      bullet: structuredClone(item.bullets[index]),
    });
    replaceDocument({
      ...current,
      sections: current.sections.map((section) =>
        section.id === sectionId
          ? {
              ...section,
              items: section.items.map((item) =>
                item.id === itemId
                  ? {
                      ...item,
                      bullets: item.bullets.filter((bullet) => bullet.id !== bulletId),
                    }
                  : item,
              ),
            }
          : section,
      ),
    });
  }

  function removePhoto() {
    const current = documentRef.current;
    if (!current?.profile.photo_url) return;
    setUndo({ kind: "photo", photoUrl: current.profile.photo_url });
    replaceDocument({
      ...current,
      profile: { ...current.profile, photo_url: "" },
    });
  }

  async function resolveDraft(action: "reload" | "copy", title?: string) {
    const draft = documentRef.current;
    if (!draft || recoveringRef.current || savePromiseRef.current || blockingOperationRef.current) {
      if (action === "copy") throw new Error("保存尚未完成，请稍后再试。");
      return;
    }
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    recoveringRef.current = true;
    setRecovering(true);
    if (action === "reload") setRecovery(null);
    setOperationError("");
    try {
      const result = action === "copy"
        ? await api.saveAs({ ...draft, title: title || draft.title })
        : await api.get(draft.id);
      if (!mountedRef.current || documentRef.current !== draft) return;
      dirtyRef.current = false;
      setUndo(null);
      reportProblem(null);
      setSaveState("saved");
      if (action === "copy") {
        newCopyRef.current = result;
        setRecovery(null);
        recoveringRef.current = false;
        navigate("/edit/" + result.id, { replace: true });
      } else {
        replaceDocument(result, false);
        selectSection(result.sections.some(s => s.id === activeId) ? activeId : null);
      }
    } catch (reason) {
      if (action === "copy") {
        throw new Error("另存失败，本页内容未丢失。" + operationMessage(reason, "请稍后再试。"));
      }
      if (reason instanceof ApiError && reason.status === 404) {
        handleError(reason, "找不到原版本");
      } else {
        setOperationError("载入失败，本页内容未丢失。" + operationMessage(reason, "请稍后再试。"));
      }
    } finally {
      recoveringRef.current = false;
      setRecovering(false);
    }
  }

  async function duplicate(title: string) {
    try {
      setOperationError("");
      const saved = await flushSave();
      if (!saved) throw new Error("简历尚未加载完成");
      const copy = await api.duplicate(saved.id, title, saved.revision);
      if (!mountedRef.current || documentRef.current?.id !== saved.id) return;
      newCopyRef.current = copy;
      setCopyDialogOpen(false);
      navigate(`/edit/${copy.id}`);
    } catch (reason) {
      if (problemRef.current || (reason instanceof ApiError && [404, 409].includes(reason.status))) {
        setCopyDialogOpen(false);
        handleError(reason, "复制失败");
        return;
      }
      throw reason;
    }
  }

  async function uploadPhoto(file?: File) {
    if (!file) return;
    let blocker: Promise<void> | null = null;
    let uploadStarted = false;
    try {
      setOperationError("");
      const current = await flushSave();
      if (!current) throw new Error("简历尚未加载完成");
      setSaveState("saving");
      uploadStarted = true;
      const upload = api.photo(current.id, file, current.revision);
      blocker = upload.then(() => undefined, () => undefined);
      blockingOperationRef.current = blocker;
      const saved = await upload;
      replaceDocument(
        (latest) => ({
          ...latest,
          profile: { ...latest.profile, photo_url: saved.profile.photo_url },
          revision: saved.revision,
          updated_at: saved.updated_at,
        }),
        false,
      );
      setSaveState(dirtyRef.current ? "saving" : "saved");
    } catch (reason) {
      if (uploadStarted) setSaveState(dirtyRef.current ? "saving" : "saved");
      handleError(reason, "照片上传失败");
    } finally {
      if (blocker) await blocker;
      if (blockingOperationRef.current === blocker) blockingOperationRef.current = null;
      if (dirtyRef.current && !problemRef.current) void flushSave().catch(() => undefined);
      if (photoRef.current) photoRef.current.value = "";
    }
  }

  async function downloadPdf() {
    setExporting(true);
    setOperationError("");
    try {
      const saved = await flushSave();
      if (!saved) throw new Error("简历尚未加载完成");
      const blob = await api.exportPdf(saved.id, saved.revision);
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement("a");
      link.href = url;
      link.download = `${saved.title}.pdf`;
      window.document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) {
      if (mountedRef.current && documentRef.current?.id === id) handleError(reason, "PDF 导出失败");
    } finally {
      setExporting(false);
    }
  }

  return (
    <main className="editor-page">
      <header className="editor-toolbar" inert={recovering}>
        <Brand />
        <button
          type="button"
          className="icon-button"
          aria-label="返回版本库"
          onClick={() => navigate("/")}
        >
          <ArrowLeft size={18} />
        </button>
        <label className="document-title">
          <input
            className="document-title-input"
            value={document.title}
            aria-label="版本名称"
            onChange={(event) =>
              replaceDocument((current) => ({ ...current, title: event.target.value }))
            }
          />
          <Pencil size={14} />
        </label>
        <div
          className={`save-status ${saveState}`}
          title="自动保存 · ⌘S / Ctrl+S 立即保存"
          role="status"
          aria-live="polite"
        >
          {saveState === "saved" && <CheckCheck size={16} />}
          {saveState === "saving" ? "正在保存" : saveState === "error"
            ? dirtyRef.current ? "未保存" : "版本已变更" : "已保存"}
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={() => problem ? setRecovery("copy") : setCopyDialogOpen(true)}
        >
          <Copy size={16} /> 复制岗位版
        </button>
        <button type="button" className="icon-button" aria-label="导出简历源文件"
          title={problem ? "下载当前草稿" : "导出 Markdown / JSON"}
          onClick={() => problem ? setRecovery("download") : setExchange(true)}>
          <FileDown size={17} />
        </button>
        <button
          type="button"
          className="primary-button"
          disabled={exporting || pageCount === 0 || !!problem || !!previewError}
          title={previewError || undefined}
          onClick={downloadPdf}
        >
          <Download size={16} />
          {exporting ? "正在导出…" : previewError ? "预览异常" : pageCount === 0 ? "正在排版…" : "导出 PDF"}
        </button>
      </header>

      {problem && <div className="save-problem" role="alert">
        <span>{recovering ? "正在处理，请稍候…" : problem.message}</span>
        <div className="save-problem-actions" inert={recovering || saveState === "saving"}>
          {problem.kind === "retry" && (
            <button type="button" onClick={() => void flushSave().catch(() => undefined)}>重试保存</button>
          )}
          <button type="button" className="primary-button" onClick={() => setRecovery("copy")}>另存为新版本</button>
          {problem.kind === "changed" && (
            <button type="button" onClick={() => dirtyRef.current ? setRecovery("reload") : void resolveDraft("reload")}>
              载入最新版
            </button>
          )}
          <button type="button" onClick={() => setRecovery("download")}>下载草稿</button>
          {dirtyRef.current && <button type="button" onClick={() => setRecovery("leave")}>放弃并返回</button>}
        </div>
      </div>}
      {recovery === "copy" && <NameDialog title="保留本页修改"
        message="将当前内容、照片和排版存入独立版本，不修改原版本或素材库。"
        initialValue={document.title + " - 本地修改"} confirmLabel="确认另存"
        onCancel={() => setRecovery(null)} onConfirm={title => resolveDraft("copy", title)} />}
      {recovery === "download" && <ConfirmDialog title="下载本页草稿？"
        message="JSON 文件包含简历正文、排版、姓名和联系方式，不含照片。请妥善保管，之后可从首页重新导入。"
        confirmLabel="下载 JSON 草稿" destructive={false} onCancel={() => setRecovery(null)}
        onConfirm={() => {
          setRecovery(null);
          downloadDraft(document);
        }} />}
      {(recovery === "reload" || recovery === "leave") && <ConfirmDialog
        title="放弃本页未保存的修改？"
        message="本页修改尚未写入资料库，放弃后无法撤销。建议先另存为新版本或下载草稿。"
        confirmLabel={recovery === "reload" ? "放弃修改并载入" : "放弃修改并返回"}
        onCancel={() => setRecovery(null)}
        onConfirm={() => {
          if (recovery === "reload") void resolveDraft("reload");
          else {
            dirtyRef.current = false;
            if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
            navigate("/");
          }
        }} />}

      {material && <MaterialDialog draft={material} fromEditor onClose={() => setMaterial(null)}
        onSaved={() => { setMaterial(null); setAdded(true); }} />}
      {added && !undo && <div className="undo-toast" role="status"><Check size={16} />已存入素材库</div>}
      {exchange && <ExportDialog language={document.language} onClose={() => setExchange(false)}
        onExport={async (format, include) => {
          const saved = await flushSave();
          if (!saved) throw new Error("请先保存简历。");
          try {
            await api.exportDocument(saved, format, include);
          } catch (reason) {
            if (reason instanceof ApiError && [404, 409].includes(reason.status)) {
              setExchange(false);
              handleError(reason, "导出失败");
              return;
            }
            throw reason;
          }
        }} />}
      {operationError && (
        <div className="floating-error" role="alert">
          {operationError}
          <button type="button" className="text-button" onClick={() => setOperationError("")}>关闭</button>
        </div>
      )}
      {undo && !recovering && (
        <div className="undo-toast" role="status" aria-live="polite">
          内容已删除
          <button
            type="button"
            onClick={() => {
              replaceDocument((current) => restoreUndoAction(current, undo));
              setUndo(null);
            }}
          >
            <RotateCcw size={14} /> 撤销
          </button>
        </div>
      )}
      {copyDialogOpen && (
        <NameDialog
          title="复制为新的岗位版本"
          message="请写明公司、岗位或日期，方便以后区分。当前版本会继续保留，新版本是一份互不影响的独立快照。"
          initialValue={`${currentDocument.title} - 公司/岗位 - ${new Date()
            .toISOString()
            .slice(0, 10)}`}
          confirmLabel="创建复制版本"
          onCancel={() => setCopyDialogOpen(false)}
          onConfirm={duplicate}
        />
      )}
      {libraryTarget && (
        <ContentLibraryDialog
          document={document}
          entries={libraryEntries}
          versions={resumeVersions}
          sourceMode={contentSourceMode}
          target={libraryTarget}
          loading={libraryLoading}
          error={libraryError}
          notice={libraryNotice}
          onClose={closeContentLibrary}
          onRetry={() => void openContentLibrary(libraryTarget, contentSourceMode)}
          onSourceModeChange={(mode) => void openContentLibrary(libraryTarget, mode)}
          onAddItem={addItemFromLibrary}
          onAddBullet={addBulletFromLibrary}
          onAddBullets={addSelectedBullets}
        />
      )}

      <div className="editor-workspace" inert={recovering}>
        <ResumeOutline
          sections={document.sections}
          activeId={activeId}
          onSelect={selectSection}
          activeItemId={activeItemId}
          onJump={(itemId) => {
            setCollapsed(false);
            setShowStyle(false);
            setJump({ itemId });
          }}
          onReorder={(sections) => replaceDocument((current) => ({ ...current, sections }))}
          onAdd={addSection}
        />
        <aside className="structure-panel" aria-label="结构化编辑">
          <div className="editor-tabs" role="group" aria-label="编辑模式">
            <button aria-pressed={!showStyle} onClick={() => setShowStyle(false)}>
              <AlignLeft size={17} /> 内容编辑
            </button>
            <button aria-pressed={showStyle} onClick={() => setShowStyle(true)}>
              <SlidersHorizontal size={16} /> 模板排版
            </button>
          </div>
          <div className="editor-scroll" ref={contentRef} hidden={showStyle}>
            {document.warnings.length > 0 && (
              <div className="warning-panel">
                <strong>导入后需要确认</strong>
                {document.warnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    replaceDocument((current) => ({ ...current, warnings: [] }))
                  }
                >
                  我已确认
                </button>
              </div>
            )}

            <section className="profile-editor" hidden={activeId !== null}>
              <div className="panel-title-row">
                <div>
                  <h2>基本信息</h2>
                </div>
                <div className="profile-photo-actions">
                  <button
                    type="button"
                    className="text-button compact"
                    disabled={!!problem}
                    onClick={() => photoRef.current?.click()}
                  >
                    <ImagePlus size={15} />
                    {document.profile.photo_url ? "替换照片" : "添加照片"}
                  </button>
                  {document.profile.photo_url && (
                    <button
                      type="button"
                      className="text-button compact danger-text"
                      onClick={removePhoto}
                    >
                      <Trash2 size={14} /> 去掉照片
                    </button>
                  )}
                </div>
                <input
                  ref={photoRef}
                  hidden
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(event) => uploadPhoto(event.target.files?.[0])}
                />
              </div>
              <div className="field-grid">
                <label>
                  简历语言
                  <select
                    aria-label="简历语言"
                    value={document.language}
                    onChange={(event) =>
                      replaceDocument((current) => ({
                        ...current,
                        language: event.target.value as ResumeLanguage,
                      }))
                    }
                  >
                    {RESUME_LANGUAGE_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  <small>内容库会默认只显示同语言的条目。</small>
                </label>
                <label>
                  姓名
                  <input
                    value={document.profile.name}
                    onChange={(event) =>
                      replaceDocument((current) => ({
                        ...current,
                        profile: { ...current.profile, name: event.target.value },
                      }))
                    }
                  />
                </label>
                <label>
                  邮箱
                  <input
                    value={document.profile.email}
                    onChange={(event) =>
                      replaceDocument((current) => ({
                        ...current,
                        profile: { ...current.profile, email: event.target.value },
                      }))
                    }
                  />
                </label>
                <label>
                  电话
                  <input
                    value={document.profile.phone}
                    onChange={(event) =>
                      replaceDocument((current) => ({
                        ...current,
                        profile: { ...current.profile, phone: event.target.value },
                      }))
                    }
                  />
                </label>
              </div>
            </section>

            {document.sections.map((section) => (
              <div key={section.id} hidden={section.id !== activeId}>
                <SectionEditor
                  section={section}
                  expanded={!collapsed && activeId === section.id}
                  onExpandedChange={(value) => setCollapsed(!value)}
                  jump={activeId === section.id ? jump : undefined}
                  onItemFocus={setActiveItemId}
                  onChange={updateSection}
                  onSaveItem={(item) => setMaterial({
                    language: document.language, section_kind: section.kind,
                    section_title: section.title, item: cloneLibraryItem(item),
                  })}
                  onDeleteSection={() => {
                    deleteSection(section.id);
                    selectSection(document.sections.find((entry) => entry.id !== section.id)?.id ?? null);
                  }}
                  onDeleteItem={(itemId) => deleteItem(section.id, itemId)}
                  onDeleteBullet={(itemId, bulletId) =>
                    deleteBullet(section.id, itemId, bulletId)
                  }
                  onOpenItemLibrary={() =>
                    void openContentLibrary({ mode: "item", sectionId: section.id })
                  }
                  onOpenBulletLibrary={(itemId) =>
                    void openContentLibrary({
                      mode: "bullet",
                      sectionId: section.id,
                      itemId,
                    })
                  }
                  onOpenItemVersions={() =>
                    void openContentLibrary(
                      { mode: "item", sectionId: section.id },
                      "versions",
                    )
                  }
                />
              </div>
            ))}
          </div>

          <div className="editor-scroll" hidden={!showStyle}>
            <section className="appearance-editor">
              <div className="panel-title-row">
                <div>
                  <h2>模板与符号</h2>
                </div>
              </div>
              <label className="styled-select-field">
                模板样式
                <select
                  value={appearance.template}
                  onChange={(event) =>
                    selectTemplate(event.target.value as TemplateStyle)
                  }
                >
                  {TEMPLATE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="style-hint">
                {TEMPLATE_OPTIONS.find((option) => option.value === appearance.template)?.hint}
              </p>
              <div className="density-control">
                <div className="density-label-row">
                  <span>版面密度</span>
                  {appearance.density.preset === "custom" && (
                    <span className="density-custom-pill">自定义</span>
                  )}
                </div>
                <div className="density-preset-group" role="group" aria-label="版面密度预设">
                  {DENSITY_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      aria-label={option.label}
                      aria-pressed={appearance.density.preset === option.value}
                      className={
                        appearance.density.preset === option.value ? "selected" : ""
                      }
                      onClick={() => applyDensityPreset(option.value)}
                    >
                      <span className="density-preset-name">
                        {appearance.density.preset === option.value && <Check size={13} />}
                        {option.label}
                      </span>
                      <small>{option.summary}</small>
                    </button>
                  ))}
                </div>
                <p className="style-hint density-hint">
                  {appearance.density.preset === "custom"
                    ? "已使用自定义排版参数；点击任一预设可快速恢复成套设置。"
                    : DENSITY_OPTIONS.find(
                        (option) => option.value === appearance.density.preset,
                      )?.hint}
                </p>
              </div>

              <details className="density-advanced">
                <summary onClick={(event) => {
                  event.preventDefault();
                  const details = event.currentTarget.closest("details")!;
                  toggleInPlace(event.currentTarget, () => { details.open = !details.open; });
                }}>
                  <span>高级排版</span>
                  <span>页边距、页眉、字号与间距</span>
                </summary>
                <div className="density-slider-list">
                  <label className="density-slider">
                    <span>
                      上下页边距
                      <output>{appearance.density.page_margin_vertical_mm} mm</output>
                    </span>
                    <input
                      type="range"
                      aria-label="上下页边距"
                      min={DENSITY_LIMITS.pageMarginVerticalMm.min}
                      max={DENSITY_LIMITS.pageMarginVerticalMm.max}
                      step={DENSITY_LIMITS.pageMarginVerticalMm.step}
                      value={appearance.density.page_margin_vertical_mm}
                      onChange={(event) =>
                        updateDensity({ page_margin_vertical_mm: Number(event.target.value) })
                      }
                    />
                  </label>
                  <label className="density-slider">
                    <span>
                      左右页边距
                      <output>{appearance.density.page_margin_horizontal_mm} mm</output>
                    </span>
                    <input
                      type="range"
                      aria-label="左右页边距"
                      min={DENSITY_LIMITS.pageMarginHorizontalMm.min}
                      max={DENSITY_LIMITS.pageMarginHorizontalMm.max}
                      step={DENSITY_LIMITS.pageMarginHorizontalMm.step}
                      value={appearance.density.page_margin_horizontal_mm}
                      onChange={(event) =>
                        updateDensity({ page_margin_horizontal_mm: Number(event.target.value) })
                      }
                    />
                  </label>
                  <label className="density-slider">
                    <span>
                      行间距
                      <output>{appearance.density.line_height.toFixed(2)}</output>
                    </span>
                    <input
                      type="range"
                      aria-label="行间距"
                      min={DENSITY_LIMITS.lineHeight.min}
                      max={DENSITY_LIMITS.lineHeight.max}
                      step={DENSITY_LIMITS.lineHeight.step}
                      value={appearance.density.line_height}
                      onChange={(event) =>
                        updateDensity({ line_height: Number(event.target.value) })
                      }
                    />
                  </label>
                  <label className="density-slider">
                    <span>
                      段间距
                      <output>{appearance.density.paragraph_spacing_percent}%</output>
                    </span>
                    <input
                      type="range"
                      aria-label="段间距"
                      min={DENSITY_LIMITS.paragraphSpacingPercent.min}
                      max={DENSITY_LIMITS.paragraphSpacingPercent.max}
                      step={DENSITY_LIMITS.paragraphSpacingPercent.step}
                      value={appearance.density.paragraph_spacing_percent}
                      onChange={(event) =>
                        updateDensity({
                          paragraph_spacing_percent: Number(event.target.value),
                        })
                      }
                    />
                  </label>
                  <label className="density-slider">
                    <span>
                      姓名与联系方式间距
                      <output>{appearance.density.name_contact_gap_mm.toFixed(1)} mm</output>
                    </span>
                    <input
                      type="range"
                      aria-label="姓名与联系方式间距"
                      min={DENSITY_LIMITS.nameContactGapMm.min}
                      max={DENSITY_LIMITS.nameContactGapMm.max}
                      step={DENSITY_LIMITS.nameContactGapMm.step}
                      value={appearance.density.name_contact_gap_mm}
                      onChange={(event) =>
                        updateDensity({
                          name_contact_gap_mm: Number(event.target.value),
                        })
                      }
                    />
                    <small>
                      向左调会同步缩小照片和页眉高度，让下方内容整体上移。
                    </small>
                  </label>
                  <label className="density-slider font-size-slider">
                    <span>
                      正文字号
                      <output>{appearance.density.font_size_pt.toFixed(1)} pt</output>
                    </span>
                    <input
                      type="range"
                      aria-label="正文字号"
                      min={DENSITY_LIMITS.fontSizePt.min}
                      max={DENSITY_LIMITS.fontSizePt.max}
                      step={DENSITY_LIMITS.fontSizePt.step}
                      value={appearance.density.font_size_pt}
                      onChange={(event) =>
                        updateDensity({ font_size_pt: Number(event.target.value) })
                      }
                    />
                    <small>建议最后调整；优先压缩页边距和段落留白。</small>
                  </label>
                  <label className="density-slider font-size-slider">
                    <span>
                      条目标题字号
                      <output>
                        {appearance.density.item_title_font_size_pt.toFixed(1)} pt
                      </output>
                    </span>
                    <input
                      type="range"
                      aria-label="条目标题字号"
                      min={DENSITY_LIMITS.itemTitleFontSizePt.min}
                      max={DENSITY_LIMITS.itemTitleFontSizePt.max}
                      step={DENSITY_LIMITS.itemTitleFontSizePt.step}
                      value={appearance.density.item_title_font_size_pt}
                      onChange={(event) =>
                        updateDensity({
                          item_title_font_size_pt: Number(event.target.value),
                        })
                      }
                    />
                    <small>建议比正文字号大 1–2 pt，以保持条目与要点的层级。</small>
                  </label>
                </div>
                {(appearance.density.font_size_pt < 10 ||
                  appearance.density.line_height < 1.34) && (
                  <p className="density-caution" role="note">
                    当前属于密集排版，导出后请按 100% 比例检查打印可读性。
                  </p>
                )}
                {appearance.density.item_title_font_size_pt -
                  appearance.density.font_size_pt <
                  0.8 && (
                  <p className="density-caution" role="note">
                    条目标题与正文字号过于接近，建议至少保留 0.8 pt 的层级差。
                  </p>
                )}
                <div className="density-footer-actions">
                  <button
                    type="button"
                    className="text-button compact density-reset"
                    onClick={() => applyDensityPreset("standard")}
                  >
                    恢复标准密度
                  </button>
                  <button
                    type="button"
                    className="icon-button inline-collapse-button"
                    aria-label="从底部收起高级排版"
                    title="收起高级排版"
                    onClick={(event) => {
                      const details = event.currentTarget.closest("details");
                      const summary = details?.querySelector("summary");
                      if (details && summary) {
                        toggleInPlace(summary, () => { details.open = false; }, { fromBottom: event.currentTarget });
                      }
                    }}
                  >
                    <ChevronUp size={15} />
                  </button>
                </div>
              </details>
              <label className="styled-select-field">
                要点符号
                <select
                  value={appearance.bullet_style}
                  onChange={(event) =>
                    updateAppearance({ bullet_style: event.target.value as BulletStyle })
                  }
                >
                  {BULLET_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            </section>

          </div>
        </aside>

        <section
          ref={panelRef}
          className="preview-panel"
          aria-label="简历预览区域"
        >
          <div className="preview-meta">
            <div className="preview-label">
              <Eye size={17} /><strong>实时预览</strong><span>A4</span>
            </div>
            <div className="preview-meta-actions">
              <div
                className="preview-zoom-control"
                role="group"
                aria-label="预览缩放"
                title="在右侧预览中双指捏合，或按住 Control 滚动缩放"
              >
                <button
                  type="button"
                  aria-label="缩小预览"
                  disabled={previewZoom <= PREVIEW_ZOOM_MIN}
                  onClick={() =>
                    changePreviewZoom((current) => current - PREVIEW_ZOOM_STEP)
                  }
                >
                  <Minus size={14} />
                </button>
                <button
                  type="button"
                  className="preview-zoom-value"
                  aria-label="恢复预览到 100%"
                  title="恢复 100%"
                  onClick={() => changePreviewZoom(1)}
                >
                  {Math.round(previewZoom * 100)}%
                </button>
                <button
                  type="button"
                  aria-label="放大预览"
                  disabled={previewZoom >= PREVIEW_ZOOM_MAX}
                  onClick={() =>
                    changePreviewZoom((current) => current + PREVIEW_ZOOM_STEP)
                  }
                >
                  <Plus size={14} />
                </button>
              </div>
              <span
                className={`page-pill${
                  pageCount === 1 ? " success" : pageCount > 2 ? " danger" : pageCount > 1 ? " warning" : ""
                }`}
                role="status"
                aria-live="polite"
              >
                {pageCount === 1
                  ? <><CircleCheck size={15} />1 页</>
                  : pageCount === 2
                    ? "2 页 · 超出单页"
                    : pageCount > 2
                      ? `${pageCount} 页 · 建议精简`
                      : "– 页"}
              </span>
              <button className="icon-button subtle" aria-label="适应预览宽度" title="适应预览宽度"
                aria-pressed={fitting} onClick={autoFit}>
                <Maximize2 size={16} />
              </button>
            </div>
          </div>
          <div className="preview-canvas" ref={canvasRef}>
            <PagedPreview
              document={document}
              zoom={previewZoom}
              onPageCount={reportPageCount}
              onError={setPreviewError}
            />
          </div>
        </section>
      </div>
    </main>
  );
}
