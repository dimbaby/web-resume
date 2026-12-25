import AppKit

struct Library {
    let folder: URL
    var linking = false
    var remember = false
    var requireExisting = false

    #if SMOKE_TEST
    static let home = URL(fileURLWithPath: ProcessInfo.processInfo.environment["SMOKE_HOME"]!)
    #else
    static let home = FileManager.default.homeDirectoryForCurrentUser
    #endif
    static let support = home.appendingPathComponent("Library/Application Support/Web Resume")
    static let config = support.appendingPathComponent("location.txt")
    static let standard = support.appendingPathComponent("data")

    static func hasDatabase(_ folder: URL) -> Bool {
        FileManager.default.fileExists(atPath: folder.appendingPathComponent("resumes.sqlite3").path)
    }

    // Finder does not use the shell's PATH. Inspect links but never execute a discovered CLI.
    static func existingCLI() -> URL? {
        let fm = FileManager.default
        var paths = ["/opt/homebrew/bin", "/usr/local/bin", home.path + "/.local/bin", home.path + "/bin"]
        for root in ["Library/Python", ".nvm/versions/node"] {
            let base = home.appendingPathComponent(root)
            let versions = (try? fm.contentsOfDirectory(atPath: base.path)) ?? []
            paths += versions.sorted().reversed().map { base.path + "/" + $0 + "/bin" }
        }
        paths += (ProcessInfo.processInfo.environment["PATH"] ?? "").components(separatedBy: ":")
        for dir in paths where dir.hasPrefix("/") {
            let cli = URL(fileURLWithPath: dir + "/webresume").resolvingSymlinksInPath()
            let bin = cli.deletingLastPathComponent()
            let folder = bin.deletingLastPathComponent().appendingPathComponent("data")
            if fm.fileExists(atPath: bin.appendingPathComponent("webresume.mjs").path),
               hasDatabase(folder) { return folder }
        }
        return nil
    }

    static func pickFolder() -> URL? {
        let panel = NSOpenPanel()
        panel.title = "选择原有资料库"
        panel.message = "请选择包含 resumes.sqlite3、assets 和 uploads 的 data 文件夹。"
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.prompt = "使用这个资料库"
        while panel.runModal() == .OK {
            if let folder = panel.url, hasDatabase(folder) { return folder }
            let alert = NSAlert()
            alert.messageText = "这个文件夹中没有 resumes.sqlite3"
            alert.informativeText = "请选中项目下的 data 文件夹，而不是项目根目录。"
            alert.runModal()
        }
        return nil
    }

    static func choose() throws -> Library? {
        if let override = ProcessInfo.processInfo.environment["RESUME_DATA_DIR"], !override.isEmpty {
            return Library(folder: URL(fileURLWithPath: override))
        }
        if FileManager.default.fileExists(atPath: config.path) {
            let path = try String(contentsOf: config, encoding: .utf8).trimmingCharacters(in: .newlines)
            if path.hasPrefix("/"), hasDatabase(URL(fileURLWithPath: path)) {
                return Library(folder: URL(fileURLWithPath: path), requireExisting: true)
            }
            let alert = NSAlert()
            alert.messageText = "找不到原来的资料库"
            alert.informativeText = "请确认目录未移动且允许访问。不会自动创建空库。\n\n" + path
            alert.addButton(withTitle: "重新定位…")
            alert.addButton(withTitle: "退出")
            guard alert.runModal() == .alertFirstButtonReturn else { return nil }
            return pickFolder().map { Library(folder: $0, linking: true, remember: true) }
        }
        let existing = existingCLI()
        let target = existing ?? standard
        let found = hasDatabase(target)
        let alert = NSAlert()
        alert.messageText = found ? "继续使用已有的简历？" : "欢迎使用简历工坊"
        alert.informativeText = (found
            ? "将直接使用原来的简历、素材、照片和回收站，首次接入前自动备份。请保留原文件夹。"
            : "简历和素材只保存在本机。用过命令行版？请选择项目里的 data 文件夹，直接沿用原有资料。")
            + "\n\n" + target.path
        alert.addButton(withTitle: found ? "使用已有资料库" : "创建本地资料库")
        alert.addButton(withTitle: "选择其他资料库…")
        alert.addButton(withTitle: "退出").keyEquivalent = "\u{1b}"
        switch alert.runModal() {
        case .alertFirstButtonReturn: return Library(folder: target, linking: found, remember: true)
        case .alertSecondButtonReturn:
            return pickFolder().map { Library(folder: $0, linking: true, remember: true) }
        default: return nil
        }
    }

    func saveLocation() throws {
        guard remember else { return }
        try FileManager.default.createDirectory(at: Self.support, withIntermediateDirectories: true,
                                                attributes: [.posixPermissions: 0o700])
        try folder.resolvingSymlinksInPath().path.write(to: Self.config, atomically: true, encoding: .utf8)
    }
}
