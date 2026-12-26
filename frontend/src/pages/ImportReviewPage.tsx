import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, CircleCheck, FileWarning, FileText, ListChecks, UserRound, Trash2 } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";
import { useWorkspaceBlocker } from "../components/useWorkspaceBlocker";
import { api } from "../api";
import { Brand } from "../components/Brand";
import "./import.css";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ImportSelection, sectionKey, selectedImportSections } from "../components/ImportSelection";
import { RESUME_LANGUAGE_OPTIONS } from "../resumeLanguage";
import type { ResumeDocument } from "../types";
import { inlineMarkdownSource, parseInlineMarkdown, plain } from "../utils";

export function ImportReviewPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const [document, setDocument] = useState<ResumeDocument | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [destinations, setDestinations] = useState<Record<string, string>>({});
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const original = useRef<ResumeDocument | null>(null);
  const submitted = useRef(false);
  const dirty = !!document && (document !== original.current || excluded.size > 0);
  const blocker = useWorkspaceBlocker(() => !submitted.current && (saving || dirty));

  useEffect(() => {
    if (!dirty && !saving) return;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (submitted.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [dirty, saving]);

  useEffect(() => {
    let active = true;
    submitted.current = false;
    setDocument(null);
    setExcluded(new Set());
    setError("");
    setDestinations({});
    api.get(id).then((value) => {
      if (active) {
        original.current = value;
        setDocument(value);
      }
    }).catch((reason: Error) => {
      if (active) setError(reason.message);
    });
    return () => { active = false; };
  }, [id]);

  async function confirmImport() {
    if (!document || saving) return;
    setSaving(true);
    setError("");
    try {
      const sections = selectedImportSections(document.sections, excluded);
      const hasUnresolved = sections.some(
        (section) => section.kind === "unresolved" && section.items.length > 0,
      );
      const saved = await api.save({
        ...document,
        sections,
        warnings: hasUnresolved
          ? document.warnings
          : document.warnings.filter((warning) => !warning.includes("已放入“待确认内容”") && !/^有 \d+ 段内容无法可靠归类/.test(warning)),
      }, { confirmImport: true });
      submitted.current = true;
      navigate(`/edit/${saved.id}`, { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "保存导入结果失败");
    } finally {
      setSaving(false);
    }
  }

  async function cancelImport() {
    if (!document || saving) return;
    setSaving(true);
    try {
      await api.remove(document.id, document.revision);
      submitted.current = true;
      navigate("/", { replace: true });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "取消导入失败");
    } finally {
      setSaving(false);
      setCancelOpen(false);
    }
  }

  function updateUnresolvedItem(itemId: string, bulletId: string, value: string) {
    setDocument((current) =>
      current
        ? {
            ...current,
            sections: current.sections.map((section) =>
              section.kind === "unresolved"
                ? {
                    ...section,
                    items: section.items.map((item) =>
                      item.id === itemId
                        ? {
                            ...item,
                            bullets: item.bullets.map(bullet => bullet.id === bulletId
                              ? { ...bullet, content: parseInlineMarkdown(value) } : bullet),
                          }
                        : item,
                    ),
                  }
                : section,
            ),
          }
        : current,
    );
  }

  function removeUnresolvedItem(itemId: string) {
    setDocument((current) => {
      if (!current) return current;
      const sections = current.sections
        .map((section) =>
          section.kind === "unresolved"
            ? { ...section, items: section.items.filter((item) => item.id !== itemId) }
            : section,
        )
        .filter((section) => section.kind !== "unresolved" || section.items.length > 0);
      return { ...current, sections };
    });
  }

  function moveUnresolvedItem(itemId: string) {
    const targetId = destinations[itemId];
    if (!targetId || !document?.sections.some(s => s.id === targetId && s.kind !== "unresolved")) return;
    // 已选条目移入未勾选模块时，仅启用该父模块，不恢复被排除的其他经历。
    if (selectedItems.some(item => item.id === itemId)) {
      setExcluded(current => {
        const next = new Set(current);
        next.delete(sectionKey(targetId));
        return next;
      });
    }
    setDocument((current) => {
      if (!current) return current;
      const unresolvedSection = current.sections.find((section) =>
        section.kind === "unresolved" && section.items.some(item => item.id === itemId));
      const item = unresolvedSection?.items.find((value) => value.id === itemId);
      if (!item) return current;
      const sections = current.sections
        .map((section) => {
          if (section.kind === "unresolved") {
            return { ...section, items: section.items.filter((value) => value.id !== itemId) };
          }
          if (section.id === targetId) {
            return { ...section, items: [...section.items, item] };
          }
          return section;
        })
        .filter((section) => section.kind !== "unresolved" || section.items.length > 0);
      return { ...current, sections };
    });
    setDestinations((current) => {
      const next = { ...current };
      delete next[itemId];
      return next;
    });
  }

  if (error && !document) {
    return (
      <main className="center-state">
        <div className="error-banner" role="alert">
          {error}
        </div>
        <button type="button" className="text-button" onClick={() => navigate("/")}>
          返回版本库
        </button>
      </main>
    );
  }
  if (!document) {
    return (
      <main className="center-state" role="status" aria-live="polite">
        正在检查导入结果…
      </main>
    );
  }

  const unresolved = document.sections.filter(section => section.kind === "unresolved").flatMap(section => section.items);
  const selectedSections = selectedImportSections(document.sections, excluded);
  const selectedItems = selectedSections.flatMap((section) => section.items);
  const selectedBulletCount = selectedItems.reduce((total, item) => total + item.bullets.length, 0);

  return (
    <main className="import-review-page">
      <header className="import-review-header">
        <Brand />
        <button
          type="button"
          className="icon-button"
          aria-label="返回版本库"
          disabled={saving}
          onClick={() => navigate("/")}
        >
          <ArrowLeft size={18} />
        </button>
        <div className="import-title">
          <h1>核对导入结果</h1>
          <p><FileText size={15} /><span>{document.source.filename}</span></p>
        </div>
        <button
          type="button"
          className="primary-button"
          disabled={saving}
          onClick={() => void confirmImport()}
        >
          <Check size={16} /> {saving ? "正在保存…" : "确认并进入编辑"}
        </button>
      </header>

      {error && (
        <div className="error-banner" role="alert">
          {error}
        </div>
      )}
      {blocker.state === "blocked" && !saving && (
        <ConfirmDialog
          title="离开导入确认页？"
          message="本次校正和勾选尚未保存。返回后，版本库仍保留导入时的完整内容。"
          confirmLabel="放弃校正并离开"
          onCancel={blocker.reset}
          onConfirm={blocker.proceed}
        />
      )}
      {cancelOpen && !saving && blocker.state !== "blocked" && (
        <ConfirmDialog
          title="放弃本次导入？"
          message="这份导入结果会移入回收站，之后仍可恢复。"
          confirmLabel="移入回收站"
          onCancel={() => setCancelOpen(false)}
          onConfirm={() => void cancelImport()}
        />
      )}

      <div className="import-review-layout" inert={saving}>
        <section className="import-review-main">
          <div className="review-section">
            <div className="panel-title-row">
              <h2><UserRound size={19} />基本信息</h2>
              {document.profile.photo_url && (
                <img
                  className="review-photo"
                  src={document.profile.photo_url}
                  alt="导入的证件照"
                />
              )}
            </div>
            <div className="field-grid">
              <label>
                简历语言
                <select
                  aria-label="简历语言"
                  value={document.language}
                  onChange={(event) =>
                    setDocument({
                      ...document,
                      language: event.target.value as ResumeDocument["language"],
                    })
                  }
                >
                  {RESUME_LANGUAGE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <small>{document.source.captured !== false && document.language !== original.current?.language
                  ? "确认后，未勾选的原文也会按所选语言入库，不翻译正文。"
                  : "语言由正文自动识别，可手动更改。"}</small>
              </label>
              <label>
                姓名
                <input
                  value={document.profile.name}
                  onChange={(event) =>
                    setDocument({
                      ...document,
                      profile: { ...document.profile, name: event.target.value },
                    })
                  }
                />
              </label>
              <label>
                邮箱
                <input
                  value={document.profile.email}
                  onChange={(event) =>
                    setDocument({
                      ...document,
                      profile: { ...document.profile, email: event.target.value },
                    })
                  }
                />
              </label>
              <label>
                电话
                <input
                  value={document.profile.phone}
                  onChange={(event) =>
                    setDocument({
                      ...document,
                      profile: { ...document.profile, phone: event.target.value },
                    })
                  }
                />
              </label>
            </div>
          </div>

          <ImportSelection
            versionOnly={document.source.captured === false}
            key={id}
            sections={document.sections}
            selectedSections={selectedSections}
            excluded={excluded}
            onChange={setExcluded}
          />
        </section>

        <aside className="import-review-aside">
          <div className="review-section import-selection-summary">
            <h2><ListChecks size={20} />本版将保留</h2>
            <p role="status">
              {selectedSections.length} 个模块 · {selectedItems.length} 段经历 · {selectedBulletCount} 条要点
            </p>
            {!selectedSections.length && <p>当前仅保留基本信息。</p>}
          </div>
          <div className="review-section">
            {document.warnings.length > 0
              ? <h2 className="review-warning-title"><FileWarning size={18} />需要确认</h2>
              : <h2><CircleCheck size={18} />解析完成</h2>}
            {document.warnings.length > 0 ? (
              document.warnings.map((warning) => <p key={warning}>{warning}</p>)
            ) : (
              <p>没有解析警告。你可以展开经历，逐条核对正文。</p>
            )}
          </div>

          {unresolved.length > 0 && (
            <div className="review-section unresolved-review">
              <h2>待确认内容</h2>
              {unresolved.map((item) => (
                <div className="unresolved-review-item" key={item.id}>
                  {item.title.length > 0 && <strong>{plain(item.title)}</strong>}
                  {!selectedItems.some(entry => entry.id === item.id) &&
                    <p>本版未勾选此经历，移入后仍需勾选才会保留。</p>}
                  {item.bullets.map((bullet, index) => (
                    <textarea key={bullet.id} rows={3}
                      aria-label={item.bullets.length === 1 ? "待确认内容" : "待确认要点 " + (index + 1)}
                      value={inlineMarkdownSource(bullet.content)}
                      onChange={(event) => updateUnresolvedItem(item.id, bullet.id, event.target.value)}
                    />
                  ))}
                  <div className="unresolved-review-actions">
                    <select
                      aria-label="目标模块"
                      value={destinations[item.id] ?? ""}
                      onChange={(event) =>
                        setDestinations((current) => ({
                          ...current,
                          [item.id]: event.target.value,
                        }))
                      }
                    >
                      <option value="">选择目标模块</option>
                      {document.sections
                        .filter((section) => section.kind !== "unresolved")
                        .map((section) => (
                          <option key={section.id} value={section.id}>
                            {section.title}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={!destinations[item.id]}
                      onClick={() => moveUnresolvedItem(item.id)}
                    >
                      移入模块
                    </button>
                    <button
                      type="button"
                      className="icon-button danger subtle"
                      aria-label="删除待确认内容"
                      onClick={() => removeUnresolvedItem(item.id)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <button
            type="button"
            className="text-button danger-text abandon-import-button"
            disabled={saving}
            onClick={() => setCancelOpen(true)}
          >
            <Trash2 size={15} /> 放弃本次导入
          </button>
        </aside>
      </div>
    </main>
  );
}
