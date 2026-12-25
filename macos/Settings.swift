import AppKit
import WebKit

extension Desktop: WKScriptMessageHandlerWithReply {
    // The web UI sends action names only. Paths always come from our own window
    // or macOS panels; never interpret JavaScript as a shell command or path.
    func userContentController(_ userContentController: WKUserContentController,
                               didReceive action: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard !switching, action.frameInfo.isMainFrame, action.webView === web,
              let url = action.frameInfo.request.url, let current = origin,
              url.scheme == current.scheme, url.host == current.host, url.port == current.port,
              web.url?.path == "/", let library, let name = action.body as? String else {
            reply(nil, "请在首页打开设置。"); return
        }
        switch name {
        case "show":
            showFolder()
            reply("已打开资料库", nil)
        case "backups":
            NSWorkspace.shared.open(library.folder.appendingPathComponent("backups"))
            reply("已打开备份文件夹", nil)
        case "copyCLI":
            copyCLI()
            reply("已复制内置 CLI 路径", nil)
        case "install":
            installCLI(reply)
        case "switch", "migrate", "standard":
            let migrate = name != "switch"
            let target: URL?
            if name == "standard" { target = Library.standard }
            else if migrate {
                let panel = NSSavePanel()
                panel.title = "选择新资料库的位置"
                panel.message = "请为新的资料库文件夹命名。不会合并或覆盖已有文件夹。"
                panel.nameFieldStringValue = "Web Resume Data"
                panel.prompt = "选择位置"
                target = panel.runModal() == .OK ? panel.url : nil
            } else { target = Library.pickFolder() }
            guard let folder = target else { reply("", nil); return }
            #if !SMOKE_TEST
            let prompt = migrate ? "迁移到新资料库？" : "切换到已有资料库？"
            let text = migrate ? "先备份并复制全部资料，校验通过后再切换。原目录保留，后续修改不再写回原目录。"
                               : "先备份当前资料库，再打开所选目录。两个资料库的内容不会合并。"
            guard message(prompt, text + "\n\n" + folder.path +
                          "\n\n请先停止旧版服务与 Agent 写入。App 和新版 CLI 将共用所选目录。",
                          confirm: migrate ? "迁移并使用" : "切换资料库") else { reply("", nil); return }
            #endif
            changeLibrary(to: folder, migrate: migrate, reply: reply)
        default:
            reply(nil, "不支持的操作。")
        }
    }

    private func installCLI(_ reply: @escaping (Any?, String?) -> Void) {
        let fm = FileManager.default
        let binary = Bundle.main.resourceURL!.appendingPathComponent("runtime/webresume")
        let target = Library.home.appendingPathComponent(".local/bin/webresume")
        if Library.existingCLI() != nil {
            reply("已保留源码版命令，无需重复安装。请用 webresume --data-dir 核对路径。", nil)
            return
        }
        if target.resolvingSymlinksInPath().path == binary.resolvingSymlinksInPath().path {
            reply("已安装至 ~/.local/bin。若找不到命令，请将该目录加入 PATH。", nil); return
        }
        if fm.fileExists(atPath: target.path) || (try? fm.destinationOfSymbolicLink(atPath: target.path)) != nil {
            reply(nil, "已有 ~/.local/bin/webresume，未覆盖。可直接复制内置 CLI 路径。"); return
        }
        guard !binary.path.hasPrefix("/Volumes/"), !binary.path.contains("/AppTranslocation/") else {
            reply(nil, "请先把 App 拖到「应用程序」，再安装命令。"); return
        }
        #if !SMOKE_TEST
        guard message("安装命令行工具？", "在 ~/.local/bin/webresume 建立指向本 App 的链接，不改动 Shell 配置。",
                      confirm: "安装") else { reply("", nil); return }
        #endif
        do {
            try fm.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            try fm.createSymbolicLink(at: target, withDestinationURL: binary)
            reply("已安装至 ~/.local/bin。若找不到命令，请将该目录加入 PATH。", nil)
        } catch { reply(nil, error.localizedDescription) }
    }
}
