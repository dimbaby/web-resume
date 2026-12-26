# 本机 Agent 与文件交换

[返回首页](../README.md) · [使用指南](usage.md)

**macOS 桌面版**：首次打开 App 选好资料库后，在「Web Resume → 复制内置 CLI 路径」获取可执行文件路径，替换下文的 `webresume` 即可。支持 `resume`、`library`、`--backup` 和 `--data-dir`。[桌面版命令示例](macos.md#本机-agent-和-cli)。

**Windows 桌面版**：在「设置 → 命令行」复制内置 CLI 路径。PowerShell 使用 `& "完整路径\webresume.cmd" --data-dir` 调用。[Windows 使用示例](windows.md)。

安装项目依赖后，可在项目根目录使用 `node bin/webresume.mjs` 代替下文中的 `webresume`，或先[配置全局命令](../README.md#日常启动)。不需要先打开网页或占用 8000 端口。从 macOS v1.1、Windows v1.2 起，两种 CLI 自动跟随桌面版选定的资料库；若显式设置 `RESUME_DATA_DIR` 则优先使用该目录。写入前可用 `webresume --version` 和 `webresume --data-dir` 核对。切换资料库后请重新获取 ID 和 revision。

## 先读取，再新建或复制

示例中的大写 ID 和修订号请替换为实际值。所有子命令支持 `--help` 和 `--json`。推荐先新建或复制岗位版，不要直接改写用户的已有简历。

```bash
webresume library list --language zh --json
webresume library search "SQL" --language zh --json
webresume resume list --json
webresume resume get RESUME_ID --json
webresume resume duplicate RESUME_ID --name "数据分析 · 岗位版" --json
webresume resume create --name "产品设计" --language zh --entry ENTRY_ID --json
```

`create` 省略 `--entry` 时是空白版本。重复指定 `--entry` 可选取多段同语言素材；按模块分类和名称分组。加 `--reuse-profile` 沿用最近编辑版本的基本信息和照片。返回的版本 ID 与素材 ID 互不相同。

## 编辑与回收站

```bash
webresume library get ENTRY_ID --json
webresume resume add RESUME_ID --entry ENTRY_ID --revision 0 --json
webresume resume add RESUME_ID --entry ENTRY_ID --bullet BULLET_ID --item TARGET_ITEM_ID --revision 1 --json
webresume resume edit RESUME_ID --file patch.json --revision 2 --json
webresume resume rename RESUME_ID --name "岗位 A" --revision 3 --json
webresume resume photo RESUME_ID --file portrait.jpg --revision 4 --json
webresume resume save-item RESUME_ID --item ITEM_ID --revision 5 --json
```

- `add` 默认放入匹配模块，不存在就新建。用 `--section` 指定目标模块，或用 `--item` 向已有经历补要点。可重复使用 `--bullet` 选取素材里的要点 ID。目标 ID 来自 `resume get`，来源 ID 来自 `library get`。
- `edit` 接受完整的 `get` 结果，或部分字段，例如 `{"profile":{"name":"林安"}}`。对象按字段合并，**数组整体替换**，编辑正文请先读取并保留未改动的模块、条目及要点。可用 `--file -` 从标准输入读取。首次创建的模块、经历、要点可省略 ID。
- 更新、移入回收站和恢复前先读最新 `revision`。修改时可把修订号写在 JSON 中。遇到 409 请重新读取并核对差异，不要强行重试覆盖。关闭网页编辑器或等待「已保存」后再交给 Agent 操作同一版本。
- 复制、另存经历和导出也支持可选的 `--revision`。例如，审阅的是第 3 次修订，就执行 `webresume resume export RESUME_ID --revision 3 --format pdf -o final.pdf --json`。若当前修订已改变，会返回 409，不生成文件。这个参数用于核对当前内容，不是读取历史版本；省略时仍使用操作开始时的最新内容。
- `save-item` 将一段经历作为独立素材存入库，不会反向覆盖已有素材。相同内容会提示重复。

```bash
webresume library create --file entry.json --json
webresume library edit ENTRY_ID --file changes.json --revision 0 --json
webresume library delete ENTRY_ID --revision 1 --json
webresume library list --trash --json
webresume library restore ENTRY_ID --revision 2 --json
```

简历也支持上面同名的 `delete`、`list --trash`、`restore`。CLI 中的删除只移至回收站。单条素材文件 `entry.json` 示例：

```json
{
  "language": "zh",
  "section_kind": "project",
  "section_title": "项目经历",
  "item": {
    "title": [{"text": "校园地图", "bold": true}],
    "date": "2025.05 – 2025.07",
    "bullets": [{"content": [{"text": "完成原型验证"}]}]
  }
}
```

## 导入、交换与 PDF

```bash
webresume library import docs/examples/resume-zh.md --json
webresume library export --language zh --format json -o library-zh.json
webresume resume import reply.json --json
webresume resume export RESUME_ID --format md -o draft.md
webresume resume export RESUME_ID --format json --include-profile -o version.json
webresume resume export RESUME_ID --format pdf -o final.pdf --json
```

- `library import` 只入库；`resume import` 默认只创建新版本，可用 `--capture` 同时入库。支持普通 Markdown、DOCX 以及下方两种交换格式。收到 Agent 的岗位改稿时，用 `resume import`，不要用恢复备份。
- 普通 Markdown 默认用最近版本补齐缺少的姓名、邮箱、电话、照片。如需保留空白，用 `webresume resume import guest.md --no-reuse-profile --json`。不影响导入文件中已有的内容，也不改变是否入库。
- 导出不覆盖已有文件。路径相对于调用命令的目录。省略 `-o` 时，Markdown / JSON 输出到标准输出，PDF 返回文件路径与页数。首次打印前要有前端构建（`npm run build`）与 Chrome；打印时会临时启动本机渲染服务，结束后退出。请检查输出的页数和正文。
- 素材库按语言分别导出，不含来源文件、个人信息栏、回收站或照片。简历交换文件默认省略个人信息栏，`--include-profile` 可附姓名、电话、邮箱。**正文和版本名不会自动脱敏**。PDF 按实际简历渲染，不受该选项影响。

JSON 交换文件使用 `schema_version: "1.0"`，`type` 为 `library` 或 `resume`，语言为 `zh` 或 `en`。与单条素材文件不同，顶层是模块数组：

```json
{
  "schema_version": "1.0",
  "type": "resume",
  "title": "产品设计 · 岗位版",
  "language": "zh",
  "sections": [{
    "kind": "project",
    "title": "项目经历",
    "items": [{
      "title": [{"text": "校园地图"}],
      "bullets": [{"content": [{"text": "完成原型验证", "bold": true}]}]
    }]
  }]
}
```

可保留导出的 `appearance` 排版配置。所有导入生成新的本地 ID。Markdown 交换文件以 `<!-- web-resume:1 resume zh -->`（或 `library`、`en`）开头，使用 `## 模块`、`### 经历`、`Date: 时间`、`Subtitle: 副标题`、`- 要点`。保留文件头时请遵循这个结构；移除文件头后按普通 Markdown 识别。需要保留所有样式时使用 JSON。
