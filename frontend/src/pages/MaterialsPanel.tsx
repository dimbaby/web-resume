import { useEffect, useRef, useState } from "react";
import {
  ArchiveRestore, ChevronDown, Download, FilePlus2, Library, Pencil, Plus,
  RefreshCw, RotateCcw, Search, Trash2, Upload,
} from "lucide-react";
import { api } from "../api";
import { emptyItem } from "../components/SectionEditor";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ExportDialog, MaterialDialog, sectionNames } from "../components/WorkspaceDialogs";
import { toggleInPlace } from "../components/toggleInPlace";
import { itemHeading, plain } from "../utils";
import type { Material, ResumeLanguage, SectionKind, StoredMaterial } from "../types";
import "./materials.css";

export function MaterialsPanel({ onCreate, message }: {
  onCreate: (language: ResumeLanguage) => void; message: string;
}) {
  const [entries, setEntries] = useState<StoredMaterial[]>([]);
  const [language, setLanguage] = useState<ResumeLanguage>("zh");
  const [kind, setKind] = useState<SectionKind | "">("");
  const [query, setQuery] = useState("");
  const [trash, setTrash] = useState(false);
  const [editing, setEditing] = useState<{ draft: Material; existing?: StoredMaterial } | null>(null);
  const [confirm, setConfirm] = useState<StoredMaterial | "reparse" | null>(null);
  const [exporting, setExporting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [refresh, setRefresh] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  useEffect(() => {
    if (editing || loading || confirm) return;
    const onFocus = () => setRefresh((value) => value + 1);
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [editing, loading, confirm]);
  useEffect(() => {
    // 回到窗口时后台刷新，保留已展开的长经历和滚动位置。
    const request = ++requestId.current;
    api.materials(trash).then((rows) => {
      if (request !== requestId.current) return;
      setEntries(rows);
      setLoadError("");
    }).catch((e: Error) => {
      if (request === requestId.current) setLoadError(e.message || "读取素材库失败");
    }).finally(() => {
      if (request === requestId.current) setLoading(false);
    });
    return () => { requestId.current++; };
  }, [trash, refresh]);

  function reset() {
    setKind(""); setQuery(""); setNotice(""); setError("");
  }

  async function act(task: () => Promise<string>) {
    requestId.current++;
    setLoading(true); setConfirm(null); setError(""); setNotice("");
    try {
      setNotice(await task());
      setRefresh((n) => n + 1);
    } catch (e) {
      setError((e as Error).message); setLoading(false);
    }
  }

  function changeTrash(entry: StoredMaterial) {
    return act(async () => {
      await api.trashMaterial(entry);
      return entry.deleted_at ? "素材已恢复。" : "已移入素材回收站，已有简历保持不变。";
    });
  }

  function importFile(file?: File) {
    if (!file) return;
    if (fileInput.current) fileInput.current.value = "";
    void act(async () => {
      const result = await api.importLibrary(file);
      reset(); setLanguage(result.language);
      return "新增 " + result.added + " 条素材，跳过 " + result.skipped +
        " 条重复或空内容。" + result.warnings.join(" ");
    });
  }

  const rows = entries.filter((entry) => entry.language === language);
  const needle = query.trim().toLocaleLowerCase();
  const visible = rows.filter(({ section_kind, section_title, item, source_filename }) =>
    (!kind || kind === section_kind) &&
    (!needle || [section_title, source_filename, plain(item.title), plain(item.subtitle), item.date,
      ...item.bullets.map((b) => plain(b.content))].some((s) => s.toLocaleLowerCase().includes(needle))));

  return <section className="archive material-archive">
    <header className="archive-heading">
      <h1>{trash ? "素材回收站" : "素材库"}</h1><span className="count-pill">{rows.length}</span>
      <div className="workspace-actions">
        {!trash && <>
          <button className="text-button" disabled={loading} onClick={() => setExporting(true)}>
            <Download size={16} />导出素材库</button>
          <button className="secondary-button" disabled={loading} onClick={() => fileInput.current?.click()}>
            <Upload size={16} />导入素材</button>
          <button className="primary-button" disabled={loading} onClick={() => {
            const k = kind || "experience";
            setEditing({ draft: { language, section_kind: k,
              section_title: sectionNames[k][language === "zh" ? 0 : 1], item: emptyItem() } });
          }}><Plus size={17} />新增经历</button>
        </>}
      </div>
    </header>
    <input type="file" hidden ref={fileInput} accept=".md,.markdown,.docx,.json"
      onChange={(e) => importFile(e.target.files?.[0])} />
    <div className="material-subhead">
      <span>{trash ? "可恢复移出的整段经历及要点。" : "在这里积累经历和要点。修改素材不会改变已创建的简历。"}</span>
      {!trash && <button className="text-button" onClick={() => onCreate(language)}>
        <FilePlus2 size={16} />用素材新建简历</button>}
    </div>
    {loadError && <div className="error-banner" role="alert">
      {loadError} <button type="button" className="text-button compact" disabled={loading}
        onClick={() => setRefresh(value => value + 1)}>重试</button>
    </div>}
    {error && <div className="error-banner" role="alert">{error}</div>}
    {(notice || message) && <div className="notice-banner" role="status">{notice || message}</div>}
    <div className="archive-toolbar">
      <div className="language-options" role="group" aria-label="筛选素材语言">
        {(["zh", "en"] as const).map((code) => <button key={code} aria-pressed={language === code}
          onClick={() => { reset(); setLanguage(code); }}>{code === "zh" ? "中文" : "英文"}
          {" · "}{entries.filter((e) => e.language === code).length}</button>)}
      </div>
      <select value={kind} aria-label="筛选分类" onChange={(e) => setKind(e.target.value as SectionKind | "")}>
        <option value="">全部分类</option>
        {Object.entries(sectionNames).map(([key, labels]) =>
          <option key={key} value={key}>{labels[0]}</option>)}
      </select>
      <label className="archive-search"><Search size={16} />
        <input type="search" value={query} placeholder="搜索经历、日期或要点…" aria-label="搜索素材"
          onChange={(e) => setQuery(e.target.value)} /></label>
    </div>
    <div className="material-tools">
      <span>{visible.length} 段经历 · {visible.reduce((n, e) => n + e.item.bullets.length, 0)} 条要点</span>
      <button className="text-button" disabled={loading} onClick={() => {
        reset(); setEntries([]); setLoadError(""); setLoading(true); setTrash(!trash);
      }}>
        {trash ? <><Library size={15} />返回素材库</> : <><ArchiveRestore size={15} />素材回收站</>}
      </button>
      {!trash && <button className="text-button" disabled={loading} onClick={() => setConfirm("reparse")}>
        <RefreshCw size={14} />从原件补录</button>}
    </div>
    {loading ? <div className="empty-library" role="status">正在读取素材…</div> :
      loadError && !entries.length ? null : !visible.length ? <div className="empty-library">
        <Library size={32} />
        <strong>{kind || needle ? "没有匹配的素材" : trash ? "暂无已移出的素材" : "从一段经历开始"}</strong>
        {kind || needle ? <button className="text-button" onClick={reset}>清除筛选</button> :
          !trash && <span>导入现有文件或手动录入，之后可反复选用。</span>}
      </div> :
      <div className="material-list">{visible.map((entry) =>
        <MaterialRow key={entry.id} entry={entry} onEdit={() => setEditing({ existing: entry,
          draft: { language, section_kind: entry.section_kind, section_title: entry.section_title, item: entry.item },
        })} onTrash={() => entry.deleted_at ? void changeTrash(entry) : setConfirm(entry)} />
      )}</div>}
    {editing && <MaterialDialog {...editing} onClose={() => setEditing(null)}
      onSaved={(entry) => {
        requestId.current++;
        setEditing(null); reset(); setLanguage(entry.language);
        setEntries((current) => [entry, ...current.filter((row) => row.id !== entry.id)]);
        const copied = editing.existing && editing.existing.id !== entry.id;
        if (copied) setRefresh(n => n + 1);
        setNotice(copied ? "已另存为新素材，未修改原条目。" : "素材已保存。");
      }} />}
    {exporting && <ExportDialog language={language} library onClose={() => setExporting(false)}
      onExport={(format, _, lang) => api.exportMaterials(lang, format)} />}
    {confirm === "reparse" ? <ConfirmDialog title="从已保存的原件补录？"
      message="重新解析已入库的简历原件，只补充缺少的内容。不覆盖已有素材，但可能重新加入你曾移除或改写的原文。"
      confirmLabel="确认补录" onCancel={() => setConfirm(null)} onConfirm={() => void act(async () => {
        const result = await api.reparse();
        return "补录 " + result.added + " 条素材，" + result.failed + " 份原件解析失败。";
      })} /> : confirm && <ConfirmDialog title="移入素材回收站？"
        message={"“" + itemHeading(confirm.item) + "”可稍后恢复。已使用它的简历不会改变。"}
        confirmLabel="移入回收站" onCancel={() => setConfirm(null)} onConfirm={() => void changeTrash(confirm)} />}
  </section>;
}

function MaterialRow({ entry, onEdit, onTrash }: { entry: StoredMaterial; onEdit: () => void; onTrash: () => void }) {
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const { item } = entry;
  const title = itemHeading(item);
  const points = full ? item.bullets : item.bullets.slice(0, 5);
  return <article className="material-row">
    <div className="material-head">
      <button className="material-summary" aria-expanded={open}
        onClick={(e) => toggleInPlace(e.currentTarget, () => setOpen(!open))}>
        <ChevronDown size={16} />
        <span className="material-name"><strong>{title}</strong>
          <small>{[entry.section_title, plain(item.subtitle) !== title && plain(item.subtitle), item.date]
            .filter(Boolean).join(" · ")}</small></span>
        <span className="count-pill">{item.bullets.length} 条要点</span>
      </button>
      {!entry.deleted_at && <button className="text-button" onClick={onEdit}
        aria-label={"编辑素材 " + title}><Pencil size={15} />编辑</button>}
      <button className="icon-button subtle" onClick={onTrash}
        aria-label={(entry.deleted_at ? "恢复素材 " : "删除素材 ") + title}>
        {entry.deleted_at ? <RotateCcw size={16} /> : <Trash2 size={16} />}</button>
    </div>
    {open && <div className="material-detail">
      <ul>{points.map((bullet) => <li key={bullet.id}>{bullet.content.map((span, index) =>
        <span key={index} style={{ fontWeight: span.bold ? 650 : undefined, fontStyle: span.italic ? "italic" : undefined }}>
          {span.text}</span>)}</li>)}</ul>
      {item.bullets.length > 5 && <button className="text-button compact" aria-expanded={full}
        onClick={(e) => toggleInPlace(e.currentTarget, () => setFull(!full))}>
        {full ? "收起多余要点" : "展开剩余 " + (item.bullets.length - 5) + " 条要点"}</button>}
      <small>{entry.source_filename || entry.source_resume_title}</small>
    </div>}
  </article>;
}
