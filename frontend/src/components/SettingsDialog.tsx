import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Copy, Database, FolderOpen, History, RefreshCw, Terminal, X } from "lucide-react";
import { api, type ReleaseInfo, type Snapshot, type WorkspaceSettings } from "../api";
import { useDialogFocus, usePreventUnload } from "./useDialogFocus";
import "./settings.css";

const tabs = [
  { title: "资料库", icon: Database },
  { title: "备份与恢复", icon: History },
  { title: "命令行", icon: Terminal },
  { title: "关于与更新", icon: RefreshCw },
];
const labels = { daily: "每日备份", manual: "完整备份", "pre-restore": "恢复前备份", imported: "外部导入" };
type Action = "standard" | "migrate" | "switch" | "show" | "backups" | "install" | "copyCLI";
type Bridge = { postMessage: (action: Action) => Promise<string> };
function desktop() {
  return (window as Window & { webkit?: {messageHandlers?: {workspace?: Bridge}} })
    .webkit?.messageHandlers?.workspace;
}

function timestamp(s: Snapshot) {
  return new Date(s.time).toLocaleString("zh-CN", { hour12: false });
}

export function SettingsDialog({ onClose, onRestored }: { onClose: () => void; onRestored: () => void }) {
  const [tab, setTab] = useState(0);
  const [info, setInfo] = useState<WorkspaceSettings>();
  const [release, setRelease] = useState<ReleaseInfo>();
  const windows = info?.platform === "Windows-x64";
  const [confirm, setConfirm] = useState<Snapshot>();
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  usePreventUnload(!!busy);
  const cancel = useRef<HTMLButtonElement>(null);
  const bridge = desktop();
  function close() {
    if (!busy) confirm ? setConfirm(undefined) : onClose();
  }
  const ref = useDialogFocus<HTMLElement>(close);
  useEffect(() => {
    let active = true;
    api.settings().then((value) => { if (active) setInfo(value); })
      .catch((reason) => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, []);
  useEffect(() => { if (confirm) cancel.current?.focus(); }, [confirm]);
  // A disabled action can lose focus while a request runs. Keep Escape and
  // Tab routed to the open dialog even when the action is replaced on success.
  useEffect(() => {
    if (document.activeElement === document.body) ref.current?.focus({ preventScroll: true });
  }, [busy, ref]);

  async function run(label: string, task: () => Promise<string>) {
    if (busy) return;
    setBusy(label);
    setMessage("");
    setError("");
    try { setMessage(await task()); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(""); }
  }
  function native(action: Action) {
    if (bridge) void run("正在处理…", () => bridge.postMessage(action));
  }
  function restore(snapshot: Snapshot) {
    void run("正在校验并恢复…", async () => {
      const result = await api.restoreSnapshot(snapshot.name);
      setConfirm(undefined);
      onRestored();
      const success = "恢复成功。恢复前的资料已保存为 backups/" + result.safety_backup;
      try {
        setInfo(await api.settings());
        return success;
      } catch {
        return success + "。未能刷新备份列表，请重新打开设置查看，无需重复恢复。";
      }
    });
  }
  return <div className="modal-backdrop">
    <section className="settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-title"
      tabIndex={-1} ref={ref}>
      <aside>
        <h2 id="settings-title">设置</h2>
        <nav aria-label="设置分类">
          {tabs.map(({ title, icon: Icon }, index) =>
            <button key={title} aria-current={tab === index ? "page" : undefined} disabled={!!busy}
              onClick={() => { setTab(index); setConfirm(undefined); setMessage(""); if (info) setError(""); }}>
              <Icon size={16} />{title}
            </button>)}
        </nav>
        {info && <small>Web Resume · {info.version}</small>}
      </aside>
      <section className="settings-pane">
        <header><h3>{tabs[tab].title}</h3>
          <button className="icon-button subtle" aria-label="关闭设置" disabled={!!busy} onClick={close}>
            <X size={18} />
          </button>
        </header>
        <div className="settings-body editor-scroll">
          {!info && !error && <p role="status">正在读取设置…</p>}
          {info && tab === 0 && <>
            <h4>当前资料库{info.standard && " · 应用数据目录"}</h4>
            <p>{info.resumes} 份简历 · {info.materials} 条素材{info.shared ? " · App 与 CLI 共用" : ""}</p>
            <div className="settings-path"><code>{info.path}</code>
              {bridge && <button className="icon-button" aria-label="打开资料库文件夹" disabled={!!busy}
                title="打开资料库文件夹" onClick={() => native("show")}><FolderOpen size={17} /></button>}
            </div>
            <hr />
            <h4>迁移当前资料库</h4>
            <p>将简历、素材、回收站、照片、原件、导出和历史备份复制到新位置。校验成功后切换，原目录保留。</p>
            {bridge && info.shared ? <>
              <div className="settings-buttons">
                {!info.standard && <button className="primary-button" disabled={!!busy} onClick={() => native("standard")}>迁移到应用数据目录</button>}
                <button className="secondary-button" disabled={!!busy} onClick={() => native("migrate")}>迁移到自选位置…</button>
              </div>
              <hr /><h4>已有其他资料库？</h4>
              <p>直接打开已有的资料库，不合并内容。切换前请停止其他服务和 Agent 写入。</p>
              <button className="secondary-button" disabled={!!busy} onClick={() => native("switch")}>切换资料库…</button>
            </> : <p>请打开桌面版进行迁移或切换。指定环境变量的独立运行不修改共用目录。</p>}
          </>}
          {info && tab === 1 && (confirm ? <>
            <h4>确认恢复到 {timestamp(confirm)}？</h4>
            <p>将替换所有简历、素材、回收站、照片与原件，不与当前内容合并。请先暂停其他窗口和 Agent 的编辑。</p>
            <div className="settings-path"><code>{confirm.name}</code></div>
            <p>恢复前会先完整备份当前资料。已导出的 PDF 不受影响。</p>
            <div className="settings-buttons">
              <button className="secondary-button" disabled={!!busy} ref={cancel} onClick={close}>取消</button>
              <button className="danger-button" disabled={!!busy} onClick={() => restore(confirm)}>备份并恢复</button>
            </div>
          </> : <>
            <div className="settings-row">
              <h4>每日自动备份</h4>
              <button role="switch" aria-label="每日自动备份" aria-checked={info.automatic} disabled={!!busy}
                onClick={() => void run("正在保存…", async () => {
                  setInfo(await api.automatic(!info.automatic));
                  return info.automatic ? "已关闭自动备份，现有备份仍保留。" : "已开启每日自动备份。";
                })}><span /></button>
            </div>
            <p>每天首次修改已有资料前保存一份完整 ZIP。仅浏览或导出不会触发。备份保存在资料库的 backups 文件夹，不会自动删除。</p>
            <div className="settings-buttons">
              <button className="primary-button" disabled={!!busy} onClick={() => void run("正在备份…", async () => {
                setInfo(await api.snapshot()); return "完整备份已保存到资料库。";
              })}>立即备份</button>
              {bridge && <button className="secondary-button" disabled={!!busy} onClick={() => native("backups")}>打开备份文件夹</button>}
            </div>
            <hr /><h4>备份历史 · {info.history.length}</h4>
            {!info.history.length && <p>还没有备份。可点击「立即备份」保存当前状态。</p>}
            <ul>{info.history.map((snapshot) => <li key={snapshot.name}>
              <div title={snapshot.name}>{timestamp(snapshot)}
                <small>{labels[snapshot.kind]} · {Math.ceil(snapshot.bytes / 1024).toLocaleString()} KB</small>
              </div>
              <button className="text-button" aria-label={"恢复 " + snapshot.name} disabled={!!busy}
                onClick={() => { setError(""); setMessage(""); setConfirm(snapshot); }}>恢复</button>
            </li>)}</ul>
          </>)}
          {info && tab === 2 && <>
            <h4>本机命令行与 Agent</h4>
            <p>使用新版 webresume 访问当前资料库。无需打开 App，命令行也能查找素材、编辑版本或导出 PDF。</p>
            {bridge && <div className="settings-buttons">
              {!windows && <button className="primary-button" disabled={!!busy} onClick={() => native("install")}>安装命令行工具</button>}
              <button className="secondary-button" disabled={!!busy} onClick={() => native("copyCLI")}><Copy size={15} />复制内置 CLI 路径</button>
            </div>}
            <p>{windows ? "安装包内含 webresume.cmd，可在 PowerShell 中使用完整路径调用。" :
              "已有源码版命令会保留。新安装的命令位于 ~/.local/bin，不会自动修改 PATH。"}</p>
            <hr /><h4>确认使用同一份资料库</h4>
            <p>在终端运行以下命令，输出应与「资料库」中的路径一致。</p>
            <div className="settings-path"><code>webresume --data-dir</code></div>
            <p>若不一致，请检查是否设置了 RESUME_DATA_DIR，或是否正在使用旧版 CLI。</p>
          </>}
          {info && tab === 3 && <>
            <h4>Web Resume · v{info.version}</h4>
            <p>仅点击检查时连接 GitHub，查询稳定版。不上传简历、照片或资料库路径。</p>
            <button className="primary-button" disabled={!!busy} onClick={() => void run("正在检查更新…", async () => {
              setRelease(undefined);
              setRelease(await api.updates());
              return "";
            })}><RefreshCw size={15} />检查更新</button>
            <hr />
            {release && <h4 role="status">{!release.latest ? "尚未找到公开的稳定版" :
              release.newer ? "发现新版本 v" + release.latest : "当前无需更新"}</h4>}
            <p>{bridge ? "更新前请先备份并退出应用。安装新版后会继续使用原资料库，无需迁移或重新导入。" :
              "源码版可在终端运行 webresume --update。桌面安装包需单独更新。"}</p>
            <div className="settings-buttons">
              {release?.download && <a className="primary-button" href={release.download} rel="noreferrer">
                下载 {windows ? "Windows 安装包" : "macOS 安装包"}
              </a>}
              <a href={release?.page ?? "https://github.com/dimbaby/web-resume/releases"}
                target={bridge ? undefined : "_blank"} rel="noreferrer">查看 GitHub 发布页 ↗</a>
            </div>
          </>}
        </div>
        {(busy || message || error) && <footer role={error ? "alert" : "status"}>
          {!busy && !error && <CheckCircle2 size={15} />}{busy || error || message}
        </footer>}
      </section>
    </section>
  </div>;
}
