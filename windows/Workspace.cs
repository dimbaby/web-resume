using System;
using System.Diagnostics;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed partial class Desktop : Form {
    static readonly string AppRoot = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Support = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                                  "Web Resume");
    static readonly string Standard = Path.Combine(Support, "data");
    static readonly string Config = Path.Combine(Support, "location.txt");
    string folder;
    bool shared, existing, remember;

    string ChooseFolder(string description) {
        using (var picker = new FolderBrowserDialog { Description = description }) {
            return picker.ShowDialog(this) == DialogResult.OK ? picker.SelectedPath : null;
        }
    }

    bool SelectLibrary() {
        folder = Environment.GetEnvironmentVariable("RESUME_DATA_DIR");
        if (!String.IsNullOrEmpty(folder)) { folder = Path.GetFullPath(folder); return true; }
        shared = true;
        if (File.Exists(Config)) {
            folder = File.ReadAllText(Config).TrimEnd('\n', '\r');
            if (Path.IsPathRooted(folder) && File.Exists(Path.Combine(folder, "resumes.sqlite3"))) {
                existing = true;
                return true;
            }
            if (MessageBox.Show(this, "找不到原资料库，请重新选择。不会自动创建空库。\n" + folder,
                    Text, MessageBoxButtons.OKCancel) != DialogResult.OK) return false;
        } else {
            var choice = MessageBox.Show(this, "是否已有简历工坊资料库？\n\n是：选择原项目的 data 文件夹，首次接入会先备份。\n" +
                "否：使用本机默认目录。\n" + Standard, Text, MessageBoxButtons.YesNoCancel, MessageBoxIcon.Question);
            if (choice == DialogResult.Cancel) return false;
            if (choice == DialogResult.No) {
                folder = Standard;
                existing = File.Exists(Path.Combine(folder, "resumes.sqlite3"));
                remember = true;
                return true;
            }
        }
        folder = ChooseFolder("选择包含 resumes.sqlite3 的原资料库目录");
        if (folder == null) return false;
        existing = remember = true;
        return true;
    }

    void RememberLibrary() {
        if (!remember) return;
        var temp = Path.Combine(Support, Guid.NewGuid().ToString("N") + ".tmp");
        File.WriteAllText(temp, folder, new UTF8Encoding(false));
        if (File.Exists(Config)) File.Replace(temp, Config, null);
        else File.Move(temp, Config);
        remember = false;
    }

    Process Launch(string arguments) {
        var start = new ProcessStartInfo(Path.Combine(AppRoot, "runtime", "python.exe"),
            "-X utf8 -B \"" + Path.Combine(AppRoot, "desktop.py") + "\" " + arguments) {
            WorkingDirectory = AppRoot, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        start.EnvironmentVariables["RESUME_DATA_DIR"] = folder;
        start.EnvironmentVariables["WEBRESUME_SHARED"] = shared ? "1" : "0";
        return Process.Start(start);
    }

    async Task<string> ActionFromSettings(string action) {
        if (action == "show" || action == "backups") {
            string path = action == "show" ? folder : Path.Combine(folder, "backups");
            Directory.CreateDirectory(path);
            Process.Start(new ProcessStartInfo(path) { UseShellExecute = true });
            return "已打开文件夹。";
        }
        if (action == "copyCLI") {
            Clipboard.SetText(Path.Combine(AppRoot, "webresume.cmd"));
            return "已复制内置 CLI 路径。";
        }
        if (!shared || (action != "migrate" && action != "standard" && action != "switch"))
            throw new InvalidOperationException("不支持此操作。");
        bool move = action != "switch";
        string dest = Standard;
        if (action != "standard") {
            dest = ChooseFolder(move ? "选择上级文件夹，将在其中创建 Web Resume Data 子目录" : "选择已有资料库文件夹");
            if (dest == null) return "已取消。";
            if (move) dest = Path.Combine(dest, "Web Resume Data");
        }
        if (MessageBox.Show(this, "请先停止其他窗口和 Agent 的写入。确认" + (move ? "复制并迁移至" : "切换至") +
            "以下资料库？\n" + dest + "\n\n原目录保留，完成后自动重新打开。", Text,
            MessageBoxButtons.OKCancel) != DialogResult.OK) return "已取消。";
        if (dest == Path.GetPathRoot(dest)) throw new IOException("请选择资料库文件夹，而不是磁盘根目录。");
        using (var helper = Launch("--workspace " + (move ? "migrate" : "switch") + " \"" + dest.TrimEnd('\\') + "\"")) {
            var error = helper.StandardError.ReadToEndAsync();
            await helper.StandardOutput.ReadToEndAsync();
            await Task.Run(() => helper.WaitForExit());
            if (helper.ExitCode != 0) throw new IOException(await error);
        }
        restart = true;
        return "正在重新打开资料库…";
    }
}
