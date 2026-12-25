# Windows 桌面版（测试版）

[返回首页](../README.md) · [使用指南](usage.md) · [命令行](cli.md)

适用于 Windows 10/11 x64，需 .NET Framework 4.7.2 或更高版本和 [Microsoft Edge WebView2 运行时](https://developer.microsoft.com/en-us/microsoft-edge/webview2/)。内置 Python、本地服务和 PDF 渲染组件，无需 WSL 或独立安装 Node.js、Python、Chrome。测试包尚未进行代码签名，请核对来源与校验值。

## 首次使用

1. 从 [Releases](https://github.com/dimbaby/web-resume/releases) 获取对应版本的 `Windows-x64-Setup.exe`。安装到当前用户的 `%LOCALAPPDATA%\Programs\Web Resume\版本号`，从开始菜单打开 **Web Resume**。
2. **已有资料库**：先在旧版备份并停止写入。首次打开选「是」，选中原项目下包含 `resumes.sqlite3` 的 `data` 文件夹。应用先备份再接入，直接使用原位置。不要选择单个 Markdown 文件或备份 ZIP。
3. **新用户**：选「否」，使用 `%LOCALAPPDATA%\Web Resume\data`。可新建简历、导入文件或从备份恢复。恢复会替换当前资料，不会合并。
4. 在「设置 → 资料库」核对路径和数量。路径记录在 `%LOCALAPPDATA%\Web Resume\location.txt`；不要把资料库放入安装目录。如果原目录移走，请重新定位，避免创建重复资料。

## 命令行与升级

「设置 → 命令行 → 复制内置 CLI 路径」可获取当前版本的命令。以下是 v1.2.1 的 PowerShell 示例：

```powershell
$wr = "$env:LOCALAPPDATA\Programs\Web Resume\1.2.1\webresume.cmd"
& $wr --data-dir
& $wr resume list --json
& $wr library list --json
```

安装不修改 PATH。已有源码版 CLI 可继续使用；v1.2 起默认读取相同的资料库位置。显式指定的 `RESUME_DATA_DIR` 优先。

在 **设置 → 关于与更新** 手动检查正式版。更新前备份并退出，运行新版本安装包。开始菜单会指向新版，旧版目录保留。若给 Agent 配置了固定路径，请同步改为新版本的 CLI 路径。
