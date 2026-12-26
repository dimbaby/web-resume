import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { Check, Download, FilePlus2, Library, X } from "lucide-react";
import { api, ApiError } from "../api";
import { cloneLibraryItem } from "../contentLibrary";
import type { ExchangeFormat, LibraryEntry, Material, ResumeLanguage, ResumeSection, StoredMaterial } from "../types";
import { uid } from "../utils";
import { excludeAll, ImportSelection, selectedImportSections } from "./ImportSelection";
import { ItemFields } from "./SectionEditor";
import { useDialogFocus, usePreventUnload } from "./useDialogFocus";
import "./workspace.css";

export const sectionNames = {
  education: ["教育经历", "Education"], experience: ["实习经历", "Work Experience"],
  project: ["项目经历", "Projects"], skills: ["专业技能", "Skills"],
  awards: ["荣誉奖项", "Awards"], campus: ["校园经历", "Activities"],
  custom: ["自定义", "Custom"], unresolved: ["待确认内容", "Unresolved"],
};

export function WorkspaceDialog({ title, children, footer, onClose, wide, error, busy }: {
  title: string; children: ReactNode; footer: ReactNode; onClose: () => void; wide?: boolean; error?: string;
  busy?: boolean;
}) {
  const ref = useDialogFocus<HTMLElement>(onClose);
  return <div className="modal-backdrop" role="presentation">
    <section className={"workspace-dialog" + (wide ? " wide" : "")} ref={ref} role="dialog"
      aria-modal="true" aria-labelledby="workspace-title" tabIndex={-1}>
      <header><h2 id="workspace-title">{title}</h2>
        <button className="icon-button subtle" aria-label="关闭" disabled={busy} onClick={onClose}><X size={18} /></button>
      </header>
      <div className="workspace-body editor-scroll" inert={busy}>{children}</div>
      {error && <div className="error-banner" role="alert">{error}</div>}
      <footer>{footer}</footer>
    </section>
  </div>;
}

function Language({ value, onChange }: { value: ResumeLanguage; onChange: (v: ResumeLanguage) => void }) {
  return <label>语言<select value={value} onChange={(e) => onChange(e.target.value as ResumeLanguage)}>
    <option value="zh">中文</option><option value="en">English</option>
  </select></label>;
}

function grouped(entries: LibraryEntry[]) {
  const groups = new Map<string, ResumeSection>();
  for (const entry of entries.slice().reverse()) {
    const key = entry.section_kind + ":" + entry.section_title;
    if (!groups.has(key)) groups.set(key, {
      id: uid(), kind: entry.section_kind, title: entry.section_title, items: [],
    });
    groups.get(key)!.items.push(cloneLibraryItem(entry.item));
  }
  return Array.from(groups.values());
}

type LibrarySelection = { sections: ResumeSection[]; excluded: Set<string>; selected: ResumeSection[] };

export function CreateDialog({ initial, fromLibrary, onClose }: {
  initial: ResumeLanguage; fromLibrary: boolean; onClose: () => void;
}) {
  const [language, setLanguage] = useState(initial);
  const [title, setTitle] = useState("");
  const [pick, setPick] = useState(fromLibrary);
  const [reuse, setReuse] = useState(false);
  const [choices, setChoices] = useState<Partial<Record<ResumeLanguage, LibrarySelection>>>({});
  const choice = choices[language];
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  useEffect(() => {
    if (!pick || choice || readError) return;
    let active = true;
    api.library({ language }).then((entries) => {
      if (!active) return;
      const sections = grouped(entries);
      const value = { sections, excluded: excludeAll(sections), selected: [] };
      setChoices(current => ({ ...current, [language]: value }));
    }).catch((e: Error) => { if (active) setReadError(e.message || "未能读取素材库"); });
    return () => { active = false; };
  }, [language, pick, choice, readError]);
  const selected = pick && choice ? choice.selected : [];
  const count = selected.reduce((sum, section) => sum + section.items.length, 0);
  const dirty = !!(title.trim() || reuse || Object.values(choices).some(value => value.selected.length));
  usePreventUnload(busy || dirty);
  function close() {
    if (!busy && (!dirty || window.confirm("放弃尚未创建的简历和当前选择？"))) onClose();
  }
  async function create() {
    if (busy) return;
    setBusy(true);
    try {
      const doc = await api.create(title.trim(), language, selected, reuse);
      navigate("/edit/" + doc.id);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return <WorkspaceDialog wide title="新建简历" error={error} busy={busy} onClose={close}
    footer={<>
      <span>{pick ? "已选 " + count + " 段经历" : "可在编辑器中添加模块"}</span>
      <button className="secondary-button" disabled={busy} onClick={close}>取消</button>
      <button className="primary-button" disabled={!title.trim() || (pick && !count) || busy}
        onClick={() => void create()}><Check size={16} />创建并编辑</button>
    </>}>
    <div className="field-grid workspace-fields">
      <label>版本名称<input value={title} maxLength={120} data-dialog-initial-focus
        placeholder="例如：产品设计 · 秋招" onChange={(e) => setTitle(e.target.value)} /></label>
      <Language value={language} onChange={next => { setReadError(""); setError(""); setLanguage(next); }} />
    </div>
    <label className="workspace-check"><input type="checkbox" checked={reuse}
      onChange={(e) => setReuse(e.target.checked)} />沿用最近编辑版本的姓名、联系方式和照片</label>
    <div className="creation-modes">
      <button aria-pressed={pick} onClick={() => setPick(true)}><Library size={17} />从素材库挑选</button>
      <button aria-pressed={!pick} onClick={() => { setPick(false); setReadError(""); }}><FilePlus2 size={17} />空白简历</button>
    </div>
    {pick && (readError ? <p role="alert">读取素材库失败：{readError}{" "}
      <button className="text-button compact" onClick={() => setReadError("")}>重新读取</button>
    </p> : !choice ? <p role="status">正在读取素材…</p> : choice.sections.length ?
      <ImportSelection key={language} sections={choice.sections} selectedSections={selected}
        excluded={choice.excluded} onChange={excluded => setChoices(current => ({
          ...current, [language]: { ...choice, excluded, selected: selectedImportSections(choice.sections, excluded) },
        }))} /> :
      <p>此语言下还没有素材。可以先创建空白简历，或在「素材库」中添加经历。</p>)}
  </WorkspaceDialog>;
}

export function MaterialDialog({ draft, existing, fromEditor, onClose, onSaved }: {
  draft: Material; existing?: StoredMaterial; fromEditor?: boolean;
  onClose: () => void; onSaved: (entry: StoredMaterial) => void;
}) {
  const [value, setValue] = useState(draft);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const { item, language, section_kind: kind } = value;
  const index = language === "zh" ? 0 : 1;
  usePreventUnload(busy || value !== draft);
  function close() {
    if (!busy && (value === draft || window.confirm("放弃尚未保存的素材更改？"))) onClose();
  }
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      const snapshot = conflict ? { ...value, item: cloneLibraryItem(value.item) } : value;
      onSaved(await api.saveMaterial(snapshot, conflict ? undefined : existing));
    } catch (e) {
      if (existing && e instanceof ApiError && (e.code === "material_changed" || e.code === "material_missing")) {
        setConflict(true);
        setError(e.code === "material_changed" ? "原素材已在其他窗口更新。可将当前修改另存为新素材，不会覆盖原内容。"
          : "原素材已移除。可将当前修改另存为新素材，不会恢复原条目。");
      } else {
        setError(e instanceof Error ? e.message : "保存素材失败。");
      }
      setBusy(false);
    }
  }
  return <WorkspaceDialog wide title={existing ? "编辑素材" : fromEditor ? "存入素材库" : "新增经历"}
    error={error} busy={busy} onClose={close} footer={<>
      <span>{existing && !conflict ? "不影响已有简历" : "保存为独立素材"}</span>
      <button className="secondary-button" disabled={busy} onClick={close}>取消</button>
      <button className="primary-button" disabled={busy || !value.section_title.trim()}
        onClick={() => void save()}><Check size={16} />{busy ? "保存中…" : conflict ? "另存为新素材" : "保存素材"}</button>
    </>}>
    {fromEditor && <p>保留想复用的要点即可。这里的修改不会影响正在编辑的简历，也不会覆盖原素材。</p>}
    <div className="field-grid material-fields">
      <Language value={language} onChange={(next) => setValue({ ...value, language: next,
        section_title: value.section_title === sectionNames[kind][index]
          ? sectionNames[kind][next === "zh" ? 0 : 1] : value.section_title })} />
      <label>分类<select value={kind} onChange={(e) => {
        const next = e.target.value as Material["section_kind"];
        setValue({ ...value, section_kind: next, section_title: next === "custom" ? "" : sectionNames[next][index] });
      }}>{Object.entries(sectionNames).map(([key, labels]) =>
        <option key={key} value={key}>{labels[0]}</option>)}</select></label>
      <label>模块名称<input value={value.section_title} onChange={(e) =>
        setValue({ ...value, section_title: e.target.value })} /></label>
    </div>
    <div className="item-editor">
      <ItemFields item={item} updateItem={(item) => setValue({ ...value, item })}
        addBullet={() => {
          const bullet = { id: uid(), content: [] };
          setValue({ ...value, item: { ...item, bullets: [...item.bullets, bullet] } });
          requestAnimationFrame(() => document.getElementById("bullet-" + bullet.id)?.focus());
        }}
        onDeleteBullet={(_, id) => setValue({ ...value, item: {
          ...item, bullets: item.bullets.filter((b) => b.id !== id),
        } })} />
    </div>
  </WorkspaceDialog>;
}

export function ExportDialog({ language, onClose, onExport, library }: {
  language: ResumeLanguage; onClose: () => void; library?: boolean;
  onExport: (format: ExchangeFormat, includeProfile: boolean, language: ResumeLanguage) => Promise<void>;
}) {
  const [format, setFormat] = useState<ExchangeFormat>("json");
  const [include, setInclude] = useState(false);
  const [lang, setLang] = useState(language);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function download() {
    setBusy(true);
    try { await onExport(format, include, lang); onClose(); }
    catch (e) { setError((e as Error).message); setBusy(false); }
  }
  return <WorkspaceDialog title={library ? "导出素材库" : "导出简历源文件"} error={error}
    onClose={onClose} footer={<>
      <button className="secondary-button" onClick={onClose}>取消</button>
      <button className="primary-button" disabled={busy} onClick={() => void download()}>
        <Download size={16} />下载 {format.toUpperCase()}</button>
    </>}>
    <div className="field-grid">
      {library && <Language value={lang} onChange={setLang} />}
      <label>格式<select value={format} onChange={(e) => setFormat(e.target.value as ExchangeFormat)}>
        <option value="json">JSON</option><option value="md">Markdown</option>
      </select></label>
    </div>
    <p>{format === "json" ? "保留结构和文字样式，适合交给 Agent 处理后再导入。" :
      "适合直接阅读与改写。排版参数与部分样式不会保留。"}</p>
    {library ? <p>包含所选语言的全部在用素材，不受搜索或分类筛选限制。不包含个人信息栏、原件和照片。</p> :
      <label className="workspace-check"><input type="checkbox" checked={include}
        onChange={(e) => setInclude(e.target.checked)} />包含姓名、电话和邮箱（不含照片）</label>}
    <p>分享前请检查正文中的个人信息。</p>
  </WorkspaceDialog>;
}
