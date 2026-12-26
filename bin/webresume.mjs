#!/usr/bin/env node
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import {
  existsSync,
  lstatSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const projectDir = dirname(scriptDir);
const isWindows = process.platform === "win32";
const npmCommand = isWindows ? "npm.cmd" : "npm";
const port = Number(process.env.WEBRESUME_PORT || 8000);
const prodUrl = "http://127.0.0.1:" + port;
const devUrl = "http://127.0.0.1:5173";
const healthUrl = prodUrl + "/api/health";
const support = isWindows ? process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local")
  : join(homedir(), "Library", "Application Support");
const location = join(support, "Web Resume", "location.txt");
function dataDirectory() {
  if (process.env.RESUME_DATA_DIR) return resolve(process.env.RESUME_DATA_DIR);
  if ((!isWindows && process.platform !== "darwin") || !existsSync(location)) return join(projectDir, "data");
  const path = readFileSync(location, "utf8").replace(/[\r\n]+$/, "");
  if (!isAbsolute(path) || !existsSync(join(path, "resumes.sqlite3"))) {
    throw new Error("找不到已选资料库，请打开 Web Resume 重新选择目录。");
  }
  return path;
}
const scriptPath = fileURLToPath(import.meta.url);

function usage() {
  console.log(`webresume - 本地简历管理器命令

用法：
  webresume --start      生产模式：构建、启动服务，并自动打开网页
  webresume --start --no-open  构建并启动服务，不打开浏览器
  webresume --dev        开发模式：启动前后端热更新服务，并自动打开网页
  webresume --serve      仅启动生产服务，不重新构建
  webresume --update     更新代码和依赖，不覆盖本地修改
  webresume --backup [路径]  创建包含简历、照片和原件的完整备份
  webresume --data-dir   显示当前资料库的绝对路径
  webresume --restore 路径  从指定备份恢复数据
  webresume --test       运行后端和前端测试
  webresume --test-browser  构建前端并在隔离资料库中验证浏览器、CLI 和 PDF
  webresume --status     查看当前服务状态
  webresume --stop       停止当前资料库的源码版生产服务
  webresume library --help  搜索、维护、导入导出本地素材
  webresume resume --help   创建、编辑、复制、导出简历，支持 --json
  webresume --help       查看帮助

常用：
  webresume --start

服务运行期间请保持终端窗口打开；按 Control+C 停止服务。`);
}

function venvPythonPath() {
  return isWindows
    ? join(projectDir, ".venv", "Scripts", "python.exe")
    : join(projectDir, ".venv", "bin", "python");
}

function ensureProject() {
  if (!existsSync(projectDir)) {
    throw new Error(`项目目录不存在：${projectDir}`);
  }
  if (!existsSync(venvPythonPath())) {
    throw new Error(
      [
        "缺少后端虚拟环境，请先执行首次安装命令。",
        isWindows
          ? "Windows: py -3 -m venv .venv && .\\.venv\\Scripts\\python -m pip install -r backend\\requirements.txt"
          : "macOS/Linux: python3 -m venv .venv && ./.venv/bin/pip install -r backend/requirements.txt",
      ].join("\n"),
    );
  }
  if (
    !existsSync(join(projectDir, "node_modules")) ||
    !existsSync(join(projectDir, "frontend", "node_modules"))
  ) {
    throw new Error("缺少前端依赖，请先执行 npm install 和 npm --prefix frontend install。");
  }
}

async function ensureVenv() {
  if (existsSync(venvPythonPath())) return;
  console.log("未检测到 Python 虚拟环境，正在创建 .venv...");
  if (isWindows) await run("py", ["-3", "-m", "venv", ".venv"]);
  else await run("python3", ["-m", "venv", ".venv"]);
}

function spawnInherit(command, args, options = {}) {
  // .cmd 不能直接由新版 Windows Node 启动。仅 npm 子命令使用固定的参数列表。
  if (isWindows && command === npmCommand) {
    if (process.env.npm_execpath?.endsWith("npm-cli.js") && existsSync(process.env.npm_execpath)) {
      command = process.execPath;
      args = [process.env.npm_execpath, ...args];
    } else {
      command = process.env.ComSpec || "cmd.exe";
      args = ["/d", "/c", "npm.cmd", ...args];
    }
  }
  const child = spawn(command, args, {
    cwd: projectDir,
    env: process.env,
    stdio: "inherit",
    windowsHide: false,
    ...options,
  });
  return child;
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawnInherit(command, args, options);
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} 退出失败：${signal ?? code}`));
    });
  });
}

async function devReady() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 900);
  try {
    const response = await fetch(devUrl + "/api/health", { signal: controller.signal, redirect: "error" });
    return response.ok && (await response.json()).app === "web-resume";
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function runningState() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), isWindows ? 3500 : 1200);
  try {
    const response = await fetch(healthUrl, { signal: controller.signal, redirect: "error" });
    if (!response.ok) return "other";
    const body = await response.json();
    if (body?.app === "web-resume") {
      const name = body.instance;
      if (typeof name !== "string" || !new RegExp("^\\.webresume-" + port + "-[a-z0-9_]{8,32}$").test(name)) {
        return "legacy";
      }
      const folder = join(dataDirectory(), name);
      if (!existsSync(folder) || !lstatSync(folder).isDirectory()) return "foreign";
      return { folder };
    }
    if (body?.status !== "ok") return "other";
    const schemaResponse = await fetch(`${prodUrl}/openapi.json`, {
      signal: controller.signal, redirect: "error",
    });
    if (!schemaResponse.ok) return "other";
    const schema = await schemaResponse.json();
    return schema?.info?.title === "Web Resume API" ? "legacy" : "other";
  } catch (error) {
    return error.cause?.code === "ECONNREFUSED" ? null : "unknown";
  } finally {
    clearTimeout(timer);
  }
}

function describePort(state) {
  const reason = {
    legacy: "检测到开发模式、手动或旧版服务",
    foreign: "检测到其他资料库的 Web Resume 服务",
    other: "端口由其他服务占用",
    unknown: "无法确认服务状态",
  }[state];
  return `端口 ${port}：${reason}。请在原终端按 Ctrl+C 停止，未结束任何进程。`;
}

function openUrl(url) {
  if (isWindows) {
    spawn("cmd", ["/c", "start", "", url], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    }).unref();
    return;
  }
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(opener, [url], {
    detached: true,
    stdio: "ignore",
  });
  child.on("error", () => {
    console.log(`请在浏览器中打开：${url}`);
  });
  child.unref();
}

async function openWhenReady(url, children, development = false) {
  for (let index = 0; index < 80; index += 1) {
    if (children.some(child => child.exitCode !== null || child.signalCode !== null || !child.pid)) return;
    if (development ? await devReady() : (await runningState())?.folder) {
      openUrl(url);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  console.error(`服务启动超时，请手动打开：${url}`);
}

function waitForExit(child) {
  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0 || signal === "SIGINT" || signal === "SIGTERM") resolve();
      else reject(new Error(`服务退出失败：${signal ?? code}`));
    });
  });
}

async function startProduction({ build = true, open = true } = {}) {
  ensureProject();
  const running = await runningState();
  if (running && !running.folder) throw new Error(describePort(running));
  if (running?.folder) {
    if (existsSync(join(running.folder, "stop"))) throw new Error("服务正在停止，请稍后再启动。");
    console.log(`Web Resume 已在运行：${prodUrl}`);
    if (open) openUrl(prodUrl);
    return;
  }
  if (build) {
    console.log("正在构建生产版本...");
    await run(npmCommand, ["run", "build"]);
  }
  const dist = join(projectDir, "frontend", "dist");
  if (!existsSync(join(dist, "index.html")) || !existsSync(join(dist, "print.css")) ||
      !existsSync(join(dist, "assets"))) {
    throw new Error("未找到完整的前端构建。请先运行 webresume --start 或 npm run build。");
  }
  console.log(`正在启动 Web Resume：${prodUrl}`);
  const child = spawnInherit(venvPythonPath(), ["-m", "backend.app.server"], {
    env: { ...process.env, APP_ORIGIN: prodUrl, WEBRESUME_PORT: String(port) },
  });
  if (open) void openWhenReady(prodUrl, [child]);
  await waitForExit(child);
}

async function startDev({ open = true } = {}) {
  ensureProject();
  if (port !== 8000) throw new Error("开发模式固定使用 8000 端口，请取消设置 WEBRESUME_PORT。");
  const running = await runningState();
  if (running?.folder) throw new Error("请先通过 webresume --stop 停止生产服务。");
  if (running) throw new Error(describePort(running));
  const children = [];
  const stopChildren = () => {
    for (const child of children) {
      if (!child.killed) child.kill();
    }
  };
  process.once("SIGINT", () => {
    stopChildren();
  });
  process.once("SIGTERM", () => {
    stopChildren();
  });

  const backend = spawnInherit(venvPythonPath(), ["-m", "uvicorn", "backend.app.main:app",
    "--host", "127.0.0.1", "--port", "8000", "--reload", "--reload-dir", "backend"], {
    env: { ...process.env, APP_ORIGIN: devUrl },
  });
  const frontend = spawnInherit(npmCommand, ["--prefix", "frontend", "run", "dev", "--", "--strictPort"]);
  children.push(backend, frontend);

  if (open) void openWhenReady(devUrl, children, true);

  try {
    await Promise.race(children.map(waitForExit));
  } finally {
    stopChildren();
  }
}

async function stopServer(state) {
  const running = state ?? await runningState();
  if (!running) {
    console.log("当前没有检测到 Web Resume 服务。");
    return;
  }
  if (!running.folder) throw new Error(describePort(running));
  const signal = join(running.folder, "stop");
  if (!existsSync(signal)) writeFileSync(signal, "", { flag: "wx", mode: 0o600 });
  // 端口可能在请求收尾时已经关闭，等该实例完成写入、释放标记后再更新。
  for (let index = 0; index < 300; index += 1) {
    if (!existsSync(running.folder)) {
      console.log("已停止 Web Resume 服务。");
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("已请求停止，服务尚未退出。请确认保存或导出已完成后重试。");
}

async function status() {
  const state = await runningState();
  if (state?.folder) console.log(`运行中：${prodUrl}`);
  else if (state) console.log(describePort(state));
  else console.log("未运行。");
}

async function runTests() {
  ensureProject();
  await run(venvPythonPath(), ["-m", "pytest", "backend/tests", "-q"]);
  await run(npmCommand, ["--prefix", "frontend", "run", "test"]);
}

const execute = promisify(execFile);

async function gitRead(...args) {
  const { stdout } = await execute("git", args, { cwd: projectDir, encoding: "utf8", windowsHide: true });
  return stdout.trim();
}

async function inspectCheckout() {
  // ZIP 解压目录有可能位于另一个 Git 仓库中，不可误更新外层项目。
  if (!existsSync(join(projectDir, ".git")) || await gitRead("rev-parse", "--show-prefix")) {
    throw new Error("当前目录不是独立的 Git 仓库。下载源码 ZIP 的用户请另行克隆仓库。");
  }
  if (await gitRead("status", "--porcelain", "--untracked-files=no")) {
    throw new Error("存在未提交的代码改动。请先保留修改，再运行更新。");
  }
  const branch = await gitRead("branch", "--show-current");
  if (!branch) throw new Error("当前未检出分支，请先检查 git status。");
  const [remote, ref, upstream] = (await gitRead("for-each-ref",
    "--format=%(upstream:remotename)%09%(upstream:remoteref)%09%(upstream)", "refs/heads/" + branch)).split("\t");
  if (!remote || remote === "." || !ref?.startsWith("refs/heads/") || !upstream?.startsWith("refs/remotes/")) {
    throw new Error("当前分支未跟踪远端分支。请先用 git branch -vv 核对更新来源。");
  }
  return { branch, remote, ref, upstream, head: await gitRead("rev-parse", "HEAD") };
}

async function prepareUpdate() {
  const current = await inspectCheckout();
  console.log("正在检查远端版本和本地改动...");
  await run("git", ["fetch", "--no-tags", "--", current.remote, current.ref]);
  const target = await gitRead("rev-parse", "--verify", current.upstream + "^{commit}");
  if (target !== await gitRead("rev-parse", "--verify", "FETCH_HEAD^{commit}")) {
    throw new Error("远端分支在检查期间发生变化，请重新运行更新。");
  }
  if (current.head !== target) {
    try {
      await gitRead("merge-base", "--is-ancestor", current.head, target);
      await gitRead("read-tree", "--dry-run", "-m", "-u", current.head, target);
    } catch {
      throw new Error("无法安全快进，可能有本地提交或文件冲突。请先核对 git status 和上游差异。");
    }
  }
  return { current, target };
}

async function updateApp() {
  if (!existsSync(projectDir)) throw new Error(`项目目录不存在：${projectDir}`);
  const { current, target } = await prepareUpdate();
  const wasRunning = await runningState();
  if (wasRunning && !wasRunning.folder) throw new Error(describePort(wasRunning));
  if (wasRunning && target === current.head) {
    console.log("当前代码已是最新版本，运行中的服务保持不变。");
    return;
  }
  await ensureVenv();
  if (wasRunning) {
    console.log("检测到 Web Resume 正在运行，正在安全停止旧服务...");
    await stopServer(wasRunning);
  }
  console.log("正在备份本地简历数据...");
  await run(venvPythonPath(), ["-m", "backend.app.maintenance", "backup"]);
  const checked = await inspectCheckout();
  if (Object.keys(current).some(key => checked[key] !== current[key])) {
    throw new Error("更新期间分支或提交发生变化，请核对后重试。");
  }
  if (current.head !== target) {
    console.log("正在应用已检查的版本...");
    await run("git", ["merge", "--ff-only", "--no-overwrite-ignore", target]);
  }
  console.log("正在加载新版更新程序...");
  await run(process.execPath, [scriptPath, "--finish-update"]);
  if (wasRunning) {
    console.log("旧服务已停止。请运行 webresume --start 启动更新后的版本。");
  }
}

async function finishUpdate() {
  await ensureVenv();
  console.log("正在更新后端依赖...");
  await run(venvPythonPath(), ["-m", "pip", "install", "-r", "backend/requirements.txt"]);
  console.log("正在更新前端依赖...");
  await run(npmCommand, ["install"]);
  await run(npmCommand, ["--prefix", "frontend", "install"]);
  console.log("正在构建生产版本...");
  await run(npmCommand, ["run", "build"]);
  console.log("更新完成。运行 webresume --start 或 npm run prod:open 即可启动。");
}

async function backupData(destination) {
  await ensureVenv();
  const args = ["-m", "backend.app.maintenance", "backup"];
  if (destination) args.push(resolve(process.cwd(), destination));
  await run(venvPythonPath(), args);
}

async function restoreData(source) {
  if (!source) throw new Error("请提供备份文件路径：webresume --restore /path/to/backup.zip");
  const running = await runningState();
  if (running?.folder) throw new Error("恢复数据前请先运行 webresume --stop。");
  if (running && running !== "other" && running !== "foreign") throw new Error(describePort(running));
  await ensureVenv();
  await run(venvPythonPath(), [
    "-m",
    "backend.app.maintenance",
    "restore",
    resolve(process.cwd(), source),
  ]);
}

async function main() {
  const args = process.argv.slice(2);
  const command = args[0] ?? "--help";
  const noOpen = args.includes("--no-open");
  const shouldOpen = args.includes("--open");
  if (process.env.RESUME_DATA_DIR) process.env.RESUME_DATA_DIR = resolve(process.env.RESUME_DATA_DIR);
  if (!["--help", "-h", "help", "--test", "test", "--test-browser", "--version"].includes(command)) {
    dataDirectory();
  }
  if (["--start", "start", "--serve", "serve", "--dev", "dev", "--stop", "stop",
       "--status", "status", "--update", "update", "--restore", "restore"].includes(command)
      && (!Number.isInteger(port) || port < 1024 || port > 65535)) {
    throw new Error("WEBRESUME_PORT 必须是 1024 到 65535 之间的整数。");
  }

  switch (command) {
    case "--data-dir":
      console.log(dataDirectory());
      break;
    case "--version":
      console.log(JSON.parse(readFileSync(join(projectDir, "package.json"), "utf8")).version);
      break;
    case "library":
    case "resume": {
      const child = spawnInherit(venvPythonPath(), ["-m", "backend.app.cli", ...args], {
        env: { ...process.env, PYTHONUTF8: "1", WEBRESUME_CWD: process.cwd() },
      });
      await new Promise((done, reject) => {
        child.once("error", reject);
        child.once("exit", (code) => { process.exitCode = code ?? 1; done(); });
      });
      break;
    }
    case "--start":
    case "start":
      await startProduction({ build: true, open: !noOpen });
      break;
    case "--serve":
    case "serve":
      await startProduction({ build: false, open: shouldOpen && !noOpen });
      break;
    case "--dev":
    case "dev":
      await startDev({ open: !noOpen });
      break;
    case "--status":
    case "status":
      await status();
      break;
    case "--test":
    case "test":
      await runTests();
      break;
    case "--test-browser":
      ensureProject();
      await run(npmCommand, ["run", "build"]);
      await run(venvPythonPath(), ["-X", "utf8", "-m", "backend.check_workbench"]);
      break;
    case "--update":
    case "update":
      await updateApp();
      break;
    case "--finish-update":
      await finishUpdate();
      break;
    case "--backup":
    case "backup":
      await backupData(args[1]);
      break;
    case "--restore":
    case "restore":
      await restoreData(args[1]);
      break;
    case "--stop":
    case "stop":
      await stopServer();
      break;
    case "--help":
    case "-h":
    case "help":
      usage();
      break;
    default:
      console.error(`未知参数：${command}`);
      usage();
      process.exitCode = 2;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
