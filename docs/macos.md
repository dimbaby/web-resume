# macOS 桌面版

[返回首页](../README.md) · [日常使用](usage.md) · [命令参考](cli.md)

适用于 Apple Silicon（M 系列），构建目标 macOS 13 或更高版本。当前为本地测试包，仅做本机临时签名，未进行 Apple Developer ID 签名或公证。只运行来源可信的构建；本地构建方式见下文。

## 安装与第一次打开

1. 打开 `Web-Resume-…-macOS-arm64.dmg`，将 **Web Resume** 拖入 **Applications（应用程序）**。推出磁盘映像，从「应用程序」启动。
2. **原来用过命令行版**：先确保原编辑器显示「已保存」，停止原服务。首次启动核对弹窗路径，选择 **使用已有资料库**。未检测到时，点 **选择其他资料库…**，选中项目里包含 `resumes.sqlite3` 的 `data` 文件夹。不要选择单份 Markdown、数据库文件或 ZIP。使用自定义 `RESUME_DATA_DIR` 的用户请选择那个目录。
3. **第一次用**：选 **创建本地资料库**。进入首页后可直接新建简历、编辑素材，或导入文件。换电脑时可以通过首页的 **恢复备份** 加载旧电脑的 ZIP；恢复是替换，不是合并。

App 使用独立窗口。关闭窗口或按 ⌘Q 会结束本次桌面服务，不影响单独启动的源码服务。PDF、交换文件和备份通过系统保存面板另存。若同名文件已存在，选一个新名称。

## 资料放在哪里

- **沿用已有目录**：首次接入先在该目录的 `backups/` 创建并校验 ZIP，包含数据库、原件、照片和回收站。成功后直接使用原库，不复制出另一份工作库，也不更改源 Markdown。保留该目录及其访问权限；若路径失效，启动时需重新定位。
- **新建资料库**：默认 `~/Library/Application Support/Web Resume/data/`。桌面版仅在上一级的 `location.txt` 记住选用的路径。菜单 **Web Resume → 在访达中显示资料库** 可查看实际位置。
- **更新**：在首页备份至其他目录，退出后用新版 App 替换旧 App 即可。不要用新包覆盖资料目录。打包的 App 不跟随 Git 更新，原 CLI 也不随 App 升级。避免用旧版本同时编辑同一份简历；恢复备份前先关闭其他窗口并暂停 Agent。

## 检查更新

从 v1.2 起，在 **设置 → 关于与更新** 点击 **检查更新**。只查询本项目公开的正式版，不自动安装，不上传简历。若有适用的 DMG，可在系统浏览器中下载。没有可用版本或网络不可用时，仍可正常离线编辑。安装后在设置中核对版本号和原资料库路径。

## 资料库位置（可选）

升级不会自动移动数据。首次使用新版建议先点首页 **备份数据**，把 ZIP 另存到项目外。停止旧服务和 Agent 写入，退出旧 App 后再安装新版本。

1. 首页点击 **设置**（⌘,），在「资料库」核对路径、简历及素材数量。数量不含回收站。
2. 选择 **迁移到应用数据目录**，或 **迁移到自选位置…** 并为新文件夹命名。App 会先备份，再复制并校验数据库、素材、照片、原件、回收站、历史备份与导出文件。目标已存在时不会覆盖。成功后自动打开新库，原目录作为迁移时的副本保留，不再接收新修改。
3. 如需使用另一套已有数据，点 **切换资料库…**，选包含 `resumes.sqlite3` 的文件夹。切换不会合并或同步两份资料。已在运行的源码服务需重启。
4. 打开新版命令行运行 `webresume --data-dir` 核对。迁移前后都不必重新导入 Markdown。保留源码目录，直到确认不再依赖原来的 CLI 链接。

**设置 → 备份与恢复** 可开关当前库的每日自动备份、立即备份、浏览历史、恢复指定 ZIP。每天第一次改动已有内容前备份；空库首次录入不会创建空快照。备份失败时写入会暂停，请检查磁盘空间和权限。备份和资料在同一块磁盘上，不会自动清理，也不能代替异地备份。

## 本机 Agent 和 CLI

在 **设置 → 命令行** 选择 **安装命令行工具**，可创建 `~/.local/bin/webresume`。不会替换原有源码命令或自动改 PATH。若命令找不到，可直接使用完整路径或在终端执行 `export PATH="$HOME/.local/bin:$PATH"`。源码版保留 `--start`、`--dev`、`--test` 和 `--update`；App 内置命令用于资料读写、导出与备份，无需启动窗口。

```bash
WR="/Applications/Web Resume.app/Contents/Resources/runtime/webresume"
"$WR" --data-dir
"$WR" resume list --json
"$WR" library search "数据分析" --json
"$WR" --backup
```

从 v1.1 起，macOS 上的内置命令与源码版命令都会读取 App 选定的路径。显式传入的 `RESUME_DATA_DIR` 优先，适用于隔离测试，不会改写 App 选用的目录。若两边数量不一致，先用 `--version` 和 `--data-dir` 核对版本与路径，不要重复导入。旧版源码命令需单独升级。更多示例见 [CLI 指南](cli.md)。

## 从源码构建 DMG

在 Apple Silicon Mac 上准备 Xcode Command Line Tools、Node.js、npm 和 uv。在项目根目录运行以下命令。建议使用独立的 CPython 3.12 构建环境，不修改源码版 `.venv`。

```bash
npm ci
npm --prefix frontend ci
uv venv --python 3.12 --managed-python .mac-build/venv
uv pip install --python .mac-build/venv/bin/python -r backend/requirements.txt pyinstaller==6.16.0 "setuptools<81"
npx playwright@1.61.1 install chromium --only-shell
npm run package:mac
```

构建脚本从本机 Playwright 缓存取 arm64 的 Chromium Headless Shell（构建号 1228）。上述 npx 命令只负责准备浏览器，不更改项目的 Python 依赖。也可以设置 `WEBRESUME_HEADLESS_SHELL` 指向带完整配套资源、许可证的 `chrome-headless-shell` 可执行文件。仅使用可信的原始发行包。

构建先生成测试窗口，用虚构数据验证编辑、自动保存、下载、旧库升级、CLI 和进程退出；再独立编译不带测试入口的正式窗口，验证后生成 `release/*.dmg`。`npm run package:mac -- --test-only` 只运行测试构建。构建使用系统临时目录，输出文件同名时会另存，安装包、测试数据和本地依赖不进入 Git。
