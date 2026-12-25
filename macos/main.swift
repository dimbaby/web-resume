import AppKit
import WebKit

struct Startup: Decodable {
    let origin: URL?
    let token: String?
    let error: String?
}

final class Desktop: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var worker = Process()
    private var input = Pipe()
    var library: Library?
    private var previous: Library?
    var switching = false
    private var exiting = false
    private var closing = false
    private var ready = false
    private var window: NSWindow!
    private let spinner = NSProgressIndicator()
    var origin: URL?
    var web: WKWebView!

    func applicationDidFinishLaunching(_ notification: Notification) {
        #if SMOKE_TEST
        setbuf(stdout, nil)
        DispatchQueue.main.asyncAfter(deadline: .now() + 55) { print("Window test timeout"); exit(1) }
        #endif
        NSApp.activate(ignoringOtherApps: true)
        configureMenus()
        do {
            guard let selected = try Library.choose() else { quit(); return }
            library = selected
            let bounds = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1280, height: 800)
            window = NSWindow(
                contentRect: NSRect(x: 0, y: 0, width: min(1480, bounds.width * 0.95),
                                    height: min(980, bounds.height * 0.90)),
                styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
            window.title = "Web Resume · 简历工坊"
            window.minSize = NSSize(width: 850, height: 580)
            window.delegate = self
            window.isReleasedWhenClosed = false
            window.center()
            window.setFrameAutosaveName("Workspace")
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "workspace")
            if #available(macOS 14.0, *) { config.preferences.inactiveSchedulingPolicy = .none }
            #if SMOKE_TEST
            // WindowServer may be locked on a build host. Only advance layout
            // timers when this test window cannot receive animation frames.
            config.userContentController.addUserScript(WKUserScript(source: """
                if (document.hidden) {
                    window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 16);
                    window.cancelAnimationFrame = clearTimeout;
                    window.requestIdleCallback = cb => setTimeout(() => cb({ timeRemaining: () => 16 }), 16);
                }
                """, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            #endif
            web = WKWebView(frame: window.contentView!.bounds, configuration: config)
            web.uiDelegate = self
            web.navigationDelegate = self
            window.contentView = web
            spinner.style = .spinning
            spinner.translatesAutoresizingMaskIntoConstraints = false
            web.addSubview(spinner)
            NSLayoutConstraint.activate([spinner.centerXAnchor.constraint(equalTo: web.centerXAnchor),
                                         spinner.centerYAnchor.constraint(equalTo: web.centerYAnchor)])
            spinner.startAnimation(nil)
            window.makeKeyAndOrderFront(nil)
            try launch(selected)
        } catch { fail(error.localizedDescription) }
    }

    private func launch(_ selected: Library) throws {
        let output = Pipe()
        worker.executableURL = Bundle.main.resourceURL!.appendingPathComponent("runtime/webresume")
        worker.arguments = ["--desktop"]
        if selected.linking { worker.arguments?.append("--link") }
        if selected.requireExisting { worker.arguments?.append("--existing") }
        worker.environment = [
            "RESUME_DATA_DIR": selected.folder.path, "HOME": Library.home.path,
            "WEBRESUME_SHARED": selected.requireExisting || selected.remember ? "1" : "0",
            "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "en_US.UTF-8",
            "TMPDIR": NSTemporaryDirectory()
        ]
        worker.standardInput = input
        worker.standardOutput = output
        try worker.run()
        DispatchQueue.global().async {
            let handle = output.fileHandleForReading
            var data = Data()
            while data.last != 10 && data.count < 65536 {
                let chunk = handle.availableData
                if chunk.isEmpty { break }
                data.append(chunk)
            }
            let result = try? JSONDecoder().decode(Startup.self, from: data)
            DispatchQueue.main.async { self.open(result) }
        }
    }

    func changeLibrary(to folder: URL, migrate: Bool, reply: @escaping (Any?, String?) -> Void) {
        guard !switching, let current = library, current.requireExisting || current.remember else {
            reply(nil, "当前资料库不能切换。"); return
        }
        switching = true
        let helper = Process()
        helper.environment = worker.environment
        helper.executableURL = worker.executableURL
        helper.arguments = ["--workspace", migrate ? "migrate" : "switch", folder.path]
        let output = Pipe()
        helper.standardError = output
        helper.standardOutput = output
        do { try helper.run() }
        catch { switching = false; reply(nil, error.localizedDescription); return }
        DispatchQueue.global().async {
            let data = output.fileHandleForReading.readDataToEndOfFile()
            helper.waitUntilExit()
            DispatchQueue.main.async {
                guard helper.terminationStatus == 0 else {
                    self.switching = false
                    reply(nil, String(decoding: data, as: UTF8.self))
                    return
                }
                reply("正在打开资料库…", nil)
                self.previous = current
                self.worker.terminationHandler = nil
                self.input.fileHandleForWriting.closeFile()
                self.input = Pipe()
                self.worker = Process()
                self.origin = nil
                self.ready = false
                let next = Library(folder: folder, linking: !migrate, requireExisting: true)
                self.library = next
                do { try self.launch(next) }
                catch { self.recover(error.localizedDescription) }
            }
        }
    }

    private func recover(_ reason: String) {
        guard let old = previous, let failed = library else { fail(reason); return }
        previous = nil
        do {
            let selected = try String(contentsOf: Library.config, encoding: .utf8)
            guard URL(fileURLWithPath: selected).resolvingSymlinksInPath().path ==
                    failed.folder.resolvingSymlinksInPath().path, Library.hasDatabase(old.folder)
                else { fail(reason); return }
            try Library(folder: old.folder, remember: true).saveLocation()
            worker.terminationHandler = nil
            input.fileHandleForWriting.closeFile()
            input = Pipe()
            worker = Process()
            let original = Library(folder: old.folder, requireExisting: true)
            library = original
            _ = message("无法打开新资料库，已切回原目录", reason)
            try launch(original)
        } catch { fail(error.localizedDescription) }
    }

    private func open(_ response: Startup?) {
        guard !exiting else { return }
        guard let url = response?.origin, url.host == "127.0.0.1", let token = response?.token,
              let cookie = HTTPCookie(properties: [.domain: "127.0.0.1", .path: "/", .name: "webresume",
                                                   .value: token, .discard: "TRUE",
                                                   HTTPCookiePropertyKey("HttpOnly"): "TRUE",
                                                   HTTPCookiePropertyKey("SameSite"): "Strict"]) else {
            recover(response?.error ?? "请检查资料库目录的读写权限和可用空间。")
            return
        }
        do { try library?.saveLocation() }
        catch { fail(error.localizedDescription); return }
        origin = url
        worker.terminationHandler = { _ in
            DispatchQueue.main.async {
                if !self.exiting { self.fail("本地服务意外退出，请重新打开简历工坊。") }
            }
        }
        web.configuration.websiteDataStore.httpCookieStore.setCookie(cookie) {
            self.web.load(URLRequest(url: url))
        }
    }

    func loaded() {
        switching = false
        previous = nil
        spinner.stopAnimation(nil)
        spinner.removeFromSuperview()
        ready = true
        #if SMOKE_TEST
        runSmokeTest()
        #endif
    }

    func message(_ title: String, _ detail: String, confirm: String? = nil) -> Bool {
        #if SMOKE_TEST
        print(title, detail)
        exit(1)
        #else
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = detail
        alert.addButton(withTitle: confirm ?? "好")
        if confirm != nil { alert.addButton(withTitle: "取消") }
        return alert.runModal() == .alertFirstButtonReturn
        #endif
    }

    func fail(_ reason: String) {
        guard !exiting else { return }
        exiting = true
        _ = message("无法打开简历工坊", reason)
        NSApp.terminate(nil)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }

    private func quit() {
        exiting = true
        NSApp.terminate(nil)
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if switching && !exiting { return .terminateCancel }
        if exiting || !ready { return .terminateNow }
        if closing { return .terminateCancel }
        closing = true
        // WKWebView does not deliver browser-style beforeunload for a native window.
        web.callAsyncJavaScript("""
            for (let i=0; i<50; i++) {
                if (window.dispatchEvent(new Event('beforeunload', {cancelable:true}))) {
                    return location.pathname.startsWith('/import/') || document.querySelector('[aria-modal="true"]')
                        ? 'confirm' : 'ok';
                }
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            return 'pending';
            """, arguments: [:], in: nil, in: .page) { result in
            self.closing = false
            let state = (try? result.get()) as? String
            if state == "ok" { self.quit() }
            else if self.message("仍有未确认的更改",
                state == "confirm" ? "尚未提交的表单或导入选择将不会保存。" : "未能确认自动保存完成，请返回检查保存状态。",
                confirm: "仍要退出") { self.quit() }
        }
        return .terminateCancel
    }

    func applicationWillTerminate(_ notification: Notification) {
        exiting = true
        worker.terminationHandler = nil
        input.fileHandleForWriting.closeFile()
    }

    @objc func showFolder() {
        if let selected = library { NSWorkspace.shared.open(selected.folder) }
    }

    @objc func copyCLI() {
        let path = Bundle.main.resourceURL!.appendingPathComponent("runtime/webresume").path
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString("'" + path.replacingOccurrences(of: "'", with: "'\\''") + "'", forType: .string)
    }

    @objc private func showSettings() {
        guard ready, !switching else { return }
        if web.url?.path == "/" {
            web.evaluateJavaScript("""
                if (!document.querySelector('[aria-modal="true"]')) {
                    document.querySelector('[data-workspace-settings]')?.click()
                }
                """)
        } else {
            _ = message("请先返回首页", "请保存当前修改后，在首页打开设置。")
        }
    }

    private func configureMenus() {
        let menu = NSMenu()
        func group(_ name: String) -> NSMenu {
            let child = NSMenu(title: name)
            menu.addItem(withTitle: name, action: nil, keyEquivalent: "").submenu = child
            return child
        }
        let app = group("Web Resume")
        app.addItem(withTitle: "关于简历工坊", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(withTitle: "设置…", action: #selector(showSettings), keyEquivalent: ",").target = self
        app.addItem(.separator())
        app.addItem(withTitle: "在访达中显示资料库", action: #selector(showFolder), keyEquivalent: "").target = self
        app.addItem(withTitle: "复制内置 CLI 路径", action: #selector(copyCLI), keyEquivalent: "").target = self
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏简历工坊", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出简历工坊", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = group("编辑")
        for (name, selector, key) in [("撤销","undo:","z"), ("重做","redo:","Z"), ("剪切","cut:","x"),
                                      ("复制","copy:","c"), ("粘贴","paste:","v"), ("全选","selectAll:","a")] {
            edit.addItem(withTitle: name, action: Selector(selector), keyEquivalent: key)
        }
        let windows = group("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.mainMenu = menu
    }
}

let app = NSApplication.shared
let desktop = Desktop()
app.setActivationPolicy(.regular)
app.delegate = desktop
app.run()
