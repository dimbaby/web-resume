<h1 align="center">Web Resume · 简历工坊</h1>

<p align="center">
  <strong>一个本地素材库，多份岗位简历。</strong><br>
  按岗位挑选经历和要点，实时预览，导出 A4 PDF。简历保存在本机，无需账号或 API 密钥。
</p>

<p align="center">
  <a href="https://github.com/dimbaby/web-resume/actions/workflows/ci.yml"><img src="https://github.com/dimbaby/web-resume/actions/workflows/ci.yml/badge.svg?branch=main" alt="跨平台 CI 状态"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2b4867" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/macOS_%C2%B7_Windows_%C2%B7_Linux-223851" alt="macOS、Windows 和 Linux">
</p>

<p align="center">
  <a href="#快速开始">快速开始</a> ·
  <a href="docs/usage.md">图文指南</a> ·
  <a href="docs/cli.md">本地 Agent CLI</a> ·
  <a href="docs/examples/product-design.pdf">查看样例 PDF</a> ·
  <a href="docs/demo/walkthrough.mp4?raw=true">下载 29 秒演示</a> ·
  <a href="#更新">更新</a>
</p>

<p align="center">
  <a href="docs/demo/walkthrough.mp4?raw=true">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/editor.png">
      <img width="100%" src="docs/demo/walkthrough.gif" alt="演示：从 6 条实习要点中保留 5 条，复制岗位版，补回第 6 条，拖动模块并导出 PDF">
    </picture>
  </a>
</p>

## 同一段经历，投两个岗位

投用户研究岗时，保留访谈和可用性测试；投协作工具设计岗时，再把权限管理的设计经历放回来。两份简历可以使用不同的措辞、顺序和版式，修改其中一份不会改动另一份。

| 想做什么 | 在简历工坊里怎么做 |
| --- | --- |
| 从零开始 | 在 **素材库** 新增经历，或在 **我的简历 → 新建简历** 选择空白版本。无需维护外部文档。 |
| 从长简历里挑内容 | 导入 Markdown 或 DOCX，按模块、经历、要点逐级勾选。未选内容仍在个人内容库。 |
| 复用写过的好句子 | [从原件或其他版本取用](docs/usage.md#复用条目和要点)，整段复制或跨经历挑选几条，跳过已有内容。 |
| 把重点放在第一页 | 拖动排序，对照实时预览调整模板、间距和字号，导出可搜索、可复制的 PDF。 |
| 分别维护中英文版 | 导入[中文](docs/examples/resume-zh.md)和[英文](docs/examples/resume-en.md)简历，默认按语言筛选素材。[双语使用方法](docs/usage.md#英文简历) |
| 交给本机 Agent | 通过 [CLI](docs/cli.md) 读写素材、复制岗位版、检查 PDF 页数。无需打开网页。 |
| 交换内容 | 以 Markdown 或 JSON 导出素材库或单份简历。收到改稿后可只导入为新版本，不改变主库。 |

## 快速开始

**桌面版**：从 [GitHub Releases](https://github.com/dimbaby/web-resume/releases) 选择对应平台的安装包。若尚无公开安装包，可按下方说明从源码运行。

| 平台 | 安装与启动 |
| --- | --- |
| [macOS · Apple Silicon](docs/macos.md) | 打开 `macOS-arm64.dmg`，将 **Web Resume** 拖入「应用程序」。 |
| [Windows · x64 测试版](docs/windows.md) | 运行 `Windows-x64-Setup.exe`，安装后从开始菜单打开。需要 WebView2 运行时。 |

两种安装包都内置本地服务、CLI 和 PDF 导出组件。**已有简历？** 首次打开请选择原项目中包含 `resumes.sqlite3` 的 `data/` 文件夹，保留原目录，不必再导入一次。

**从源码运行**：准备 Git、Python（建议 3.11）、Node.js（建议 22，含 npm）和 Google Chrome（用于导出 PDF）。在希望存放项目的目录打开终端，按系统选择一组命令。安装后，程序位于该目录下的 `web-resume` 文件夹。

### macOS / Linux

```bash
git clone https://github.com/dimbaby/web-resume.git
cd web-resume
python3 -m venv .venv
./.venv/bin/python -m pip install -r backend/requirements.txt
npm ci
npm --prefix frontend ci
npm run prod:open
```

### Windows PowerShell

可在 Windows 原生环境运行，无需 WSL。若没有 `py` 命令，但已安装 Python 3，可将 `py -3` 换成 `python`。

```powershell
git clone https://github.com/dimbaby/web-resume.git
cd web-resume
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
npm.cmd ci
npm.cmd --prefix frontend ci
npm.cmd run prod:open
```

启动后会自动打开 [http://127.0.0.1:8000](http://127.0.0.1:8000)。使用期间保持终端打开，按 `Ctrl+C` 停止服务。下文的 `npm` 命令在 PowerShell 中也可写成 `npm.cmd`。

## 用示例做一份岗位简历

1. 在首页点击 **导入简历**，选择项目里的 [docs/examples/resume-zh.md](docs/examples/resume-zh.md)。
2. 在 **选择本版内容** 中展开「实习经历 → 青禾科技」，取消勾选最后一条「权限管理」，再点 **确认并进入编辑**。未勾选的要点仍在个人内容库。
3. 点击 **复制岗位版**，命名为「产品设计 · 协作工具」。在副本的「实习经历」中点 **选择已有要点**，勾选 **仅看可添加**，加入刚才跳过的那条。原版仍保留 5 条，副本有 6 条。
4. 在大纲中把「实习经历」拖到「教育经历」上方。进入 **模板排版**，选择「现代清爽」和「紧凑」，点击 **导出 PDF**。

[查看这次导出的 PDF](docs/examples/product-design.pdf) · [阅读图文指南](docs/usage.md) · 演示和示例均为虚构资料。

## 日常启动

在项目目录执行 `npm run prod:open` 即可构建、启动并打开网页。已有构建且代码未变时，用 `npm run start:open` 可跳过构建。

也可以使用项目自带的命令：macOS / Linux 执行 `./bin/webresume --start`，Windows PowerShell 执行 `.\bin\webresume.cmd --start`。更多命令见[命令速查](docs/usage.md#命令速查)。

<details>
<summary>可选：配置在任意目录运行 webresume --start</summary>

**macOS / Linux**：在项目根目录创建一次符号链接。已有同名命令时，先用 `command -v webresume` 确认指向。

```bash
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/bin/webresume" "$HOME/.local/bin/webresume"
export PATH="$HOME/.local/bin:$PATH"
webresume --help
```

`export` 只影响当前终端。如果新终端找不到命令，把这行 `export` 加入当前 Shell 的启动配置（例如 zsh 的 `$HOME/.zshrc`）。

**Windows**：将项目的 `bin` 文件夹完整路径加入用户环境变量 `Path`，重新打开 PowerShell，执行 `webresume --help` 确认。

</details>

## 更新

**桌面版**：从 v1.2 起可在 **设置 → 关于与更新 → 检查更新** 查看正式版本。仅点击检查时访问 GitHub，不上传简历。备份后退出 App，Mac 用新版 DMG 替换「应用程序」中的 Web Resume，Windows 运行新版安装包。资料库仍在原路径。`webresume --update` 只更新源码版。

通过 Git 克隆安装的用户无需重装。等编辑页显示「已保存」，在项目目录运行：

```bash
npm run update
npm run start:open
```

已配置全局命令时，可在任意目录依次运行 `webresume --update` 和 `webresume --start`。

更新程序会先检查本地改动并获取上游版本。如果远端不可达、存在未提交的代码改动或无法快进，正在运行的服务不会被关闭。需要更新时，程序会停止旧服务、备份本地数据、快进到已检查的提交，然后更新依赖并重新构建。**更新成功后再启动**。遇到报错时，见[更新遇到问题](docs/usage.md#更新遇到问题)。

## 数据与备份

macOS 从 v1.1 起，App、内置 CLI 和新版源码 CLI 共用选定的资料库。已有用户可在 **设置 → 资料库** 将项目中的 `data/` 迁移到独立目录。新建库默认在 `~/Library/Application Support/Web Resume/data/`。未配置桌面版时，源码版继续使用项目下的 `data/`。用 `webresume --data-dir` 核对路径。

**设置 → 备份与恢复** 默认每天首次修改已有资料前保存一份完整备份，可随时手动备份或恢复。换电脑前，用首页的 **备份数据** 将 ZIP 另存到其他位置。恢复会替换当前版本库，不会合并两份数据。详见[备份与恢复](docs/usage.md#备份与恢复)。

## 开发与测试

前端使用 React、TypeScript、Vite 和 dnd-kit，后端使用 FastAPI 和 SQLite。预览由 Paged.js 分页，PDF 由 Playwright 调用源码版的本机 Chrome 或桌面版的内置 Chromium 生成。

| 在项目目录运行 | 用途 |
| --- | --- |
| `npm run dev:open` | 开启热更新并打开前端（端口 5173），后端使用端口 8000 |
| `npm run build` | 仅构建前端 |
| `npm start` | 运行已有生产构建，不自动打开浏览器 |
| `npm test` | 运行前后端测试 |
| `npm run test:browser` | 重新构建前端，在隔离资料库中实测导入、跨版本选择、CLI 冲突、5 套模板的 PDF 分页和 ZIP 恢复。需本机 Chrome 或设置 `CHROME_PATH` |

[GitHub Actions](https://github.com/dimbaby/web-resume/actions/workflows/ci.yml) 在 Ubuntu、macOS 和 Windows 上运行测试、前端构建和命令行入口检查。测试使用虚构数据。

桌面安装包构建、校验与发布步骤见[发布指南](docs/releases.md)。

## 许可证

[MIT License](LICENSE)
