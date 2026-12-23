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

## 本机 Agent 和 CLI

安装不会改 PATH，也不会替换已有的 `webresume`。用过源码版且选中了同一目录时，原命令继续可用，包括 `--start`、`--dev`、`--test` 和 `--update`。仅安装 App 时，可复制菜单里的 **复制内置 CLI 路径**，无需先在后台运行 App。

```bash
WR="/Applications/Web Resume.app/Contents/Resources/runtime/webresume"
"$WR" --data-dir
"$WR" resume list --json
"$WR" library search "数据分析" --json
"$WR" --backup
```

内置命令与 App 共用选定的库，显式传入的 `RESUME_DATA_DIR` 优先。原源码命令仍使用原项目的 `data/` 或其环境变量。若两边数量不一致，先比对目录，不要重复导入。更多示例见 [CLI 指南](cli.md)。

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
