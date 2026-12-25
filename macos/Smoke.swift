// Compiled into the test window only. Never include automation in the release app.
import AppKit
import WebKit

extension Desktop {
    func smokeDestination(_ name: String) -> URL {
        print("WebKit download: \(name)")
        return Library.home.appendingPathComponent("window.pdf")
    }

    func runSmokeTest() {
        print("WebKit document ready")
        if library?.folder.path != Library.standard.path {
            web.callAsyncJavaScript("""
                for (let i = 0; i < 100 && !document.querySelector('.open-resume'); i++)
                    await new Promise(resolve => setTimeout(resolve, 80));
                document.querySelector('[data-workspace-settings]').click();
                for (let i = 0; i < 100; i++) {
                    const migrate = Array.from(document.querySelectorAll('button'))
                        .find(b => b.textContent.includes('迁移到应用数据目录'));
                    if (migrate) { migrate.click(); return 'started'; }
                    await new Promise(resolve => setTimeout(resolve, 80));
                }
                throw new Error('No migration action: ' + document.body.innerText.slice(-250));
                """, arguments: [:], in: nil, in: .page) { result in
                if case .failure(let error) = result { print(error); exit(1) }
            }
            return
        }
        print("Loaded migrated library")
        web.callAsyncJavaScript("""
            async function wait(find, label) {
                for (let i = 0; i < 300; i++) {
                    const value = find();
                    if (value) return value;
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
                throw new Error('Timeout: ' + label + ': ' + document.body.innerText.slice(0, 180));
            }
            const button = await wait(() => document.querySelector('.open-resume'), 'home');
            const archive = document.querySelector('.archive');
            const card = button.closest('.resume-card');
            for (let i = 0; i < 24; i++) card.after(card.cloneNode(true));
            const checkScroll = () => {
                archive.scrollTop = archive.scrollHeight;
                const last = archive.querySelector('.resume-card:last-child');
                if (archive.scrollTop <= 0 || last.getBoundingClientRect().bottom > innerHeight + 1)
                    throw new Error('Cannot reach last resume');
                archive.scrollTop = 0;
            };
            checkScroll();
            document.querySelector('[data-workspace-settings]').click();
            const buttons = () => Array.from(document.querySelectorAll('.settings-dialog button'));
            (await wait(() => buttons().find(b => b.textContent === '命令行'), 'settings')).click();
            (await wait(() => buttons().find(b => b.textContent === '安装命令行工具'), 'install')).click();
            await wait(() => document.querySelector('.settings-dialog footer')?.textContent.includes('已安装'), 'CLI link');
            document.querySelector('[aria-label="关闭设置"]').click();
            await wait(() => getComputedStyle(archive).overflowY === 'auto', 'unlock scroll');
            checkScroll();
            button.click();
            const pdf = await wait(() => Array.from(document.querySelectorAll('button'))
                .find(b => b.textContent.includes('导出 PDF') && !b.disabled), 'preview');
            const pages = document.querySelectorAll('.paged-target .pagedjs_page');
            if (!pages.length || !pages[0].innerText.trim()) throw new Error('Empty preview');
            pdf.click();
            await wait(() => {
                const error = document.querySelector('[role=alert]');
                if (error) throw new Error(error.innerText);
                return !pdf.disabled;
            }, 'export');
            return pages.length;
            """, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let pages):
                print("WebKit preview: \(pages) page(s)")
            case .failure(let error):
                print("WebKit failure: \((error as NSError).userInfo)")
                exit(1)
            }
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        web.evaluateJavaScript("""
            const title = document.querySelector('.document-title-input');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(title, 'Mac 自动保存');
            title.dispatchEvent(new Event('input', {bubbles: true}));
            """) { _, error in
            if let error { print(error); exit(1) }
            NSApp.terminate(nil)
        }
    }
}
