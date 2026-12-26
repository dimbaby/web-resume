# 桌面版构建与发布

## 本地检查

- 在项目根目录安装依赖后运行 `npm test` 和 `npm run test:browser`。后者包含生产构建，需要本机 Chrome 或通过 `CHROME_PATH` 指定 Chromium。所有验证都应使用临时资料库和虚构数据。
- 浏览器检查会下载一份带照片的中文 PDF，再用 24 段虚构英文经历切换 5 套模板和 3 档密度，逐页核对预览和 PDF 中 48 条要点的位置与顺序。不同平台可因字体而有不同分页，但同一次运行的预览与导出必须一致。
- [macOS 打包](macos.md#从源码构建-dmg)：在 Apple Silicon 上运行 `npm run package:mac`。测试窗口覆盖首页滚动、设置、切换资料库、自动保存与 PDF 导出。
- Windows x64：准备 Python 3.12、Node.js 22、uv 和 .NET Framework 4.8 开发工具。运行 `python -m pip install -r backend/requirements.txt`、`npm ci`、`npm --prefix frontend ci`、`npm run package:windows`。脚本校验嵌入版 Python、WebView2 SDK 和浏览器压缩包的 SHA-256，生成安装程序，解压并逐文件比对。Windows 上额外测试 CLI、共享目录、私有桌面服务和 PDF。
- 在已配置 macOS 打包环境、Mono 和 uv 的 Mac 上也可运行 `.mac-build/venv/bin/python windows/build.py` 交叉构建。此时只验证打包与解压，不能代替 Windows 原生验证。

## GitHub Actions

[Desktop packages](../.github/workflows/release.yml) 有两种触发方式：

1. 手动运行：分别构建 macOS 和 Windows 安装包，在任务的 Artifacts 中下载。不会创建 Release。
2. 发布版本标签（如 `v1.2.0`）：标签必须与前后端和根项目版本一致。两端测试和打包成功后，生成含 DMG、EXE、`SHA256SUMS.txt` 的 **Release 草稿**。常规分支推送不触发发布。

发布前在两种系统上手动检查首次启动、已有库接入、窗口滚动、安装升级、导入、导出与退出，核对校验值和发布说明，标注签名及已知限制。仅在审核完成后手动发布稳定版。应用内检查只读取公开正式版，不读取草稿和预发布版。

不要上传源码项目的 `data/`、`location.txt`、工作目录、私人简历或测试备份；只分发经过校验的构建产物。
