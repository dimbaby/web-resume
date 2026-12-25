using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed partial class Desktop : Form {
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    Process worker;
    bool ready, checking, exiting, changing, restart;
    string origin;
    class Startup {
        public string origin { get; set; }
        public string token { get; set; }
        public string error { get; set; }
    }

    [STAThread]
    static void Main() {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var window = new Desktop()) {
            Application.Run(window);
            if (window.restart) Process.Start(Application.ExecutablePath);
        }
    }

    Desktop() {
        Text = "Web Resume · 简历工坊";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        MinimumSize = new Size(850, 580);
        var area = Screen.PrimaryScreen.WorkingArea;
        Size = new Size(Math.Min(1460, area.Width * 95 / 100), Math.Min(980, area.Height * 90 / 100));
        StartPosition = FormStartPosition.CenterScreen;
        Controls.Add(view);
        Shown += Start;
        FormClosing += CheckClose;
        FormClosed += (s, e) => {
            if (worker == null) return;
            worker.StandardInput.Close();
            worker.Dispose();
        };
    }

    async void Start(object sender, EventArgs ev) {
        try {
            if (!SelectLibrary()) { Close(); return; }
            Directory.CreateDirectory(Support);
            var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Support, "WebView"));
            if (IsDisposed) return;
            var options = environment.CreateCoreWebView2ControllerOptions();
            options.IsInPrivateModeEnabled = true;
            await view.EnsureCoreWebView2Async(environment, options);
            if (IsDisposed) return;
            var web = view.CoreWebView2;
            web.Settings.IsPasswordAutosaveEnabled = false;
            web.Settings.IsGeneralAutofillEnabled = false;
            web.Settings.AreDevToolsEnabled = false;
            web.Settings.IsZoomControlEnabled = false;
            web.NewWindowRequested += (s, e) => e.Handled = true;
            web.NavigationStarting += Navigate;
            web.WebMessageReceived += Message;
            worker = Launch("--desktop" + (existing ? (remember ? " --link" : " --existing") : ""));
            worker.BeginErrorReadLine();
            var result = json.Deserialize<Startup>(await worker.StandardOutput.ReadLineAsync() ?? "{}");
            if (IsDisposed) return;
            if (result.error != null) throw new IOException(result.error);
            if (result.origin == null || !result.origin.StartsWith("http://127.0.0.1:") ||
                    String.IsNullOrEmpty(result.token)) throw new IOException("本地服务启动失败。");
            origin = result.origin;
            RememberLibrary();
            var cookies = web.CookieManager;
            var cookie = cookies.CreateCookie("webresume", result.token, "127.0.0.1", "/");
            cookie.IsHttpOnly = true;
            cookie.SameSite = CoreWebView2CookieSameSiteKind.Strict;
            cookies.AddOrUpdateCookie(cookie);
            await web.AddScriptToExecuteOnDocumentCreatedAsync(@"
              if (location.origin === " + json.Serialize(origin) + @" && window === top) {
                const pending = new Map();
                let next = 0;
                chrome.webview.addEventListener('message', ({data}) => {
                  const request = pending.get(data.id);
                  if (!request) return;
                  pending.delete(data.id);
                  if (data.error) request.reject(new Error(data.error));
                  else request.resolve(data.message);
                });
                window.webkit = { messageHandlers: { workspace: {
                  postMessage(action) { return new Promise((resolve,reject) => {
                    const id = ++next;
                    pending.set(id,{resolve,reject});
                    chrome.webview.postMessage(id + ':' + action);
                  }) }
                } } };
              }");
            if (IsDisposed) return;
            web.NavigationCompleted += (s, e) => {
                if (e.IsSuccess && view.Source.AbsoluteUri == origin + "/") Text = "Web Resume · 我的简历";
            };
            ready = true;
            web.Navigate(origin + "/");
        } catch (Exception error) {
            if (IsDisposed) return;
            if (error is WebView2RuntimeNotFoundException) {
                if (MessageBox.Show(this, "需要 Microsoft Edge WebView2 运行时。打开微软官方下载页？",
                    Text, MessageBoxButtons.YesNo) == DialogResult.Yes)
                    Process.Start("https://developer.microsoft.com/en-us/microsoft-edge/webview2/");
            } else MessageBox.Show(this, error.Message, Text, MessageBoxButtons.OK, MessageBoxIcon.Error);
            exiting = true;
            Close();
        }
    }

    void Navigate(object sender, CoreWebView2NavigationStartingEventArgs e) {
        if (origin != null && (e.Uri.StartsWith(origin + "/", StringComparison.Ordinal) ||
            e.Uri.StartsWith("blob:" + origin + "/", StringComparison.Ordinal))) return;
        e.Cancel = true;
        const string releases = "https://github.com/dimbaby/web-resume/releases";
        if (e.IsUserInitiated && (e.Uri == releases || e.Uri.StartsWith(releases + "/", StringComparison.Ordinal)))
            Process.Start(e.Uri);
    }

    async void Message(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
        if (!ready || changing || e.Source != origin + "/" || view.Source.AbsoluteUri != origin + "/") return;
        string request;
        try { request = e.TryGetWebMessageAsString(); } catch { return; }
        int id;
        var parts = request.Split(':');
        if (parts.Length != 2 || !Int32.TryParse(parts[0], out id)) return;
        changing = true;
        string message = null, error = null;
        try { message = await ActionFromSettings(parts[1]); }
        catch (Exception ex) { error = ex.Message; }
        finally { changing = false; }
        if (restart) { exiting = true; Close(); return; }
        view.CoreWebView2.PostWebMessageAsJson(json.Serialize(new { id, message, error }));
    }

    async void CheckClose(object sender, FormClosingEventArgs e) {
        if (!ready || exiting) return;
        e.Cancel = true;
        if (checking || changing) return;
        checking = true;
        string state = null;
        try {
            for (int i = 0; i < 50; i++) {
                state = await view.ExecuteScriptAsync(@"
                    !dispatchEvent(new Event('beforeunload',{cancelable:true})) ? 'wait' :
                    (location.pathname.startsWith('/import/') || document.querySelector('[aria-modal=true]'))
                        ? 'confirm' : 'ok'");
                if (state != "\"wait\"") break;
                await Task.Delay(100);
            }
        } catch (Exception) { state = null; }
        checking = false;
        if (state == "\"ok\"" || MessageBox.Show(this, "有未确认的表单或更改。仍然退出吗？",
                Text, MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes) {
            exiting = true;
            Close();
        }
    }
}
