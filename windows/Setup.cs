using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class Setup {
    static void Extract(string destination) {
        if (Directory.Exists(destination) || File.Exists(destination))
            throw new IOException("目标已存在，不会覆盖已有安装。");
        var staging = destination + ".install-" + Guid.NewGuid().ToString("N");
        Directory.CreateDirectory(staging);
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("WebResume.zip"))
        using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
            foreach (var entry in zip.Entries) {
                var path = Path.GetFullPath(Path.Combine(staging, entry.FullName));
                if (!path.StartsWith(staging + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("安装包路径无效。");
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                entry.ExtractToFile(path, false);
            }
        }
        if (!File.Exists(Path.Combine(staging, "Web Resume.exe"))) throw new InvalidDataException("安装包不完整。");
        Directory.Move(staging, destination);
    }

    static void Shortcut(string folder, string application) {
        Directory.CreateDirectory(folder);
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
        string link = Path.Combine(folder, "Web Resume.lnk");
        dynamic shortcut = shell.CreateShortcut(link);
        shortcut.TargetPath = application;
        shortcut.WorkingDirectory = Path.GetDirectoryName(application);
        shortcut.IconLocation = application + ",0";
        shortcut.Save();
    }

    [STAThread]
    static int Main(string[] args) {
        // CI extracts into a fresh temporary folder without touching user shortcuts.
        if (args.Length == 2 && args[0] == "--extract") {
            try { Extract(Path.GetFullPath(args[1])); return 0; }
            catch (Exception e) { Console.Error.WriteLine(e.Message); return 1; }
        }
        if (args.Length > 0) return 1;
        Application.EnableVisualStyles();
        var version = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
        var title = "安装 Web Resume " + version;
        var root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                "Programs", "Web Resume");
        var target = Path.Combine(root, version);
        var app = Path.Combine(target, "Web Resume.exe");
        bool exists = File.Exists(app);
        if (MessageBox.Show((exists ? "此版本已安装。是否重新创建快捷方式？" :
            "将为当前用户安装至：\n" + target + "\n\n请先退出旧版。原有资料库、CLI 和旧版目录会保留。") +
            "\n\n将在开始菜单创建或更新 Web Resume 快捷方式。", title,
            MessageBoxButtons.OKCancel, MessageBoxIcon.Information) != DialogResult.OK) return 0;
        int result = 0;
        using (var window = new Form { Text = title, Width = 440, Height = 110,
                StartPosition = FormStartPosition.CenterScreen, ControlBox = false, FormBorderStyle = FormBorderStyle.FixedDialog }) {
            window.Controls.Add(new ProgressBar { Dock = DockStyle.Bottom, Style = ProgressBarStyle.Marquee });
            window.Controls.Add(new Label { Text = "正在准备应用和本地 PDF 导出组件…", Dock = DockStyle.Fill,
                TextAlign = System.Drawing.ContentAlignment.MiddleCenter });
            window.Shown += async (sender, ev) => {
                try {
                    if (!exists) await Task.Run(() => Extract(target));
                    Shortcut(Environment.GetFolderPath(Environment.SpecialFolder.Programs), app);
                    if (MessageBox.Show(window, "安装完成。现在打开 Web Resume？", title,
                            MessageBoxButtons.YesNo) == DialogResult.Yes) Process.Start(app);
                } catch (Exception e) {
                    result = 1;
                    MessageBox.Show(window, e.Message + "\n" + target, title, MessageBoxButtons.OK, MessageBoxIcon.Error);
                } finally { window.Close(); }
            };
            Application.Run(window);
        }
        return result;
    }
}
