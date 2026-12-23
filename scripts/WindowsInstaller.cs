// Build from a clean public checkout with scripts/build_windows.py.
using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;

[assembly: AssemblyTitle("TuneSeek Setup")]
[assembly: AssemblyProduct("TuneSeek")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class Ui
{
    internal static bool Chinese = (Environment.GetEnvironmentVariable("TUNESEEK_LANG")
        ?? System.Globalization.CultureInfo.CurrentUICulture.Name).StartsWith("zh", StringComparison.OrdinalIgnoreCase);

    internal static string Pick(string zh, string en)
    {
        return Chinese ? zh : en;
    }
}

internal static class Package
{
    internal static string CheckPath(string input)
    {
        if (string.IsNullOrWhiteSpace(input) || !Regex.IsMatch(input.Trim(), @"^[A-Za-z]:\\"))
            throw new IOException(Ui.Pick(@"请选择本机磁盘中的文件夹，例如 D:\Apps\TuneSeek。", @"Choose a folder on a local drive, such as D:\Apps\TuneSeek."));
        string dir = Path.GetFullPath(input.Trim()).TrimEnd('\\');
        if (dir.Length < 4 || dir.Length > 92 || dir.IndexOfAny("&!%#;".ToCharArray()) != -1)
            throw new IOException(Ui.Pick("请选择较短的安装目录，路径中请勿使用 & ! % # ; 等字符。", "Choose a shorter path without these characters: & ! % # ;"));
        CheckParents(dir);
        return dir;
    }

    static void CheckParents(string path)
    {
        for (var d = new DirectoryInfo(path); d != null; d = d.Parent)
            if (d.Exists && (d.Attributes & FileAttributes.ReparsePoint) != 0)
                throw new IOException(Ui.Pick("安装路径包含目录联接或符号链接。请另选本机文件夹。", "The path contains a junction or symbolic link. Choose another local folder."));
    }

    static string Hash(Stream s)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(s)).Replace("-", "");
    }

    internal static void Extract(string dir)
    {
        string root = CheckPath(dir) + "\\";
        string marker = root + ".tuneseek-package";
        using (var data = typeof(Package).Assembly.GetManifestResourceStream("app.zip"))
        {
            string id = Hash(data);
            Directory.CreateDirectory(root);
            if (Directory.EnumerateFileSystemEntries(root).Any())
            {
                if (!File.Exists(marker) || File.ReadAllText(marker) != id)
                    throw new IOException(Ui.Pick("此处已有其他文件或版本，已保留原内容。请选择空文件夹。", "This folder contains other files or a different version. Choose an empty folder. Your files have not been changed."));
            }
            else File.WriteAllText(marker, id);

            data.Position = 0;
            using (var zip = new ZipArchive(data, ZipArchiveMode.Read))
            {
                foreach (var entry in zip.Entries)
                {
                    if (entry.Name.Length == 0) continue;
                    string dest = Path.GetFullPath(root + entry.FullName);
                    if (!dest.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException(Ui.Pick("安装包路径无效。", "Invalid path in the installation package."));
                    string parent = Path.GetDirectoryName(dest);
                    CheckParents(parent);
                    Directory.CreateDirectory(parent);
                    using (var source = entry.Open())
                    {
                        if (File.Exists(dest))
                        {
                            using (var file = File.OpenRead(dest))
                                if (Hash(source) != Hash(file))
                                    throw new IOException(Ui.Pick("已保留修改过的文件，请另选空目录安装。\n", "A modified file was preserved. Choose an empty folder to install TuneSeek.\n") + dest);
                            continue;
                        }
                        using (var output = new FileStream(dest, FileMode.CreateNew, FileAccess.Write))
                            source.CopyTo(output);
                    }
                }
            }
        }
    }

    internal static void Install(string dir, bool cpu, bool official, Action<string> log)
    {
        if (File.Exists(Path.Combine(dir, @"data\server-processes.json")))
            throw new IOException(Ui.Pick("检测到服务运行记录。请先从原目录运行 stop.bat 再重试。", "A service record was found. Run stop.bat in the original folder and try again."));
        Extract(dir);
        string shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
        var info = new ProcessStartInfo(shell,
            "-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File .\\setup.ps1" +
            (cpu ? " -TorchVariant cpu" : "") + (official ? " -UseOfficial" : ""))
        {
            WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        info.EnvironmentVariables["TUNESEEK_LANG"] = Ui.Chinese ? "zh" : "en";
        info.EnvironmentVariables["PYTHONUTF8"] = "1";
        info.EnvironmentVariables["PYTHONUNBUFFERED"] = "1";
        info.EnvironmentVariables["PIP_PROGRESS_BAR"] = "off";
        using (var process = new Process { StartInfo = info })
        {
            DataReceivedEventHandler append = (sender, e) =>
            {
                if (!string.IsNullOrWhiteSpace(e.Data)) log(e.Data);
            };
            process.OutputDataReceived += append;
            process.ErrorDataReceived += append;
            process.Start();
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            process.WaitForExit();
            if (process.ExitCode != 0)
                throw new IOException(Ui.Pick("安装未完成。请查看上方输出，排除故障后在同一目录重试。", "Setup could not finish. Check the log above, fix the issue and try again in the same folder."));
        }
        foreach (string file in new[] { @"frontend\dist\index.html", @".venv\Scripts\python.exe", "start.bat" })
            if (!File.Exists(Path.Combine(dir, file))) throw new IOException(Ui.Pick("安装缺少 ", "Missing installation file: ") + file);
    }

    internal static void Shortcut(string dir)
    {
        string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
        if (desktop.Length == 0) throw new IOException(Ui.Pick("找不到桌面目录。", "Desktop folder not found."));
        string path = Path.Combine(desktop, "TuneSeek.lnk");
        if (File.Exists(path)) throw new IOException(Ui.Pick("已有同名快捷方式，原快捷方式已保留。", "A TuneSeek shortcut already exists. The existing shortcut was kept."));
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        dynamic link = shell.CreateShortcut(path);
        link.TargetPath = Path.Combine(dir, "start.bat");
        link.WorkingDirectory = dir;
        link.IconLocation = Path.Combine(dir, "TuneSeek.ico") + ",0";
        link.Save();
    }
}

internal sealed class Installer : Form
{
    readonly TextBox folder = new TextBox();
    readonly ComboBox language = new ComboBox();
    readonly Button browse = new Button(), action = new Button();
    readonly CheckBox shortcut = new CheckBox(), cpu = new CheckBox(), official = new CheckBox();
    readonly Label status = new Label();
    readonly ProgressBar progress = new ProgressBar();
    readonly TextBox details = new TextBox();
    readonly BackgroundWorker worker = new BackgroundWorker { WorkerReportsProgress = true };
    string target;
    bool ready;

    T Put<T>(T item, string label, int x, int y, int w, int h) where T : Control
    {
        item.SetBounds(x, y, w, h);
        item.Text = label;
        Controls.Add(item);
        return item;
    }

    internal Installer()
    {
        language.DropDownStyle = ComboBoxStyle.DropDownList;
        language.Items.AddRange(new object[] { "English", "简体中文" });
        language.SelectedIndex = Ui.Chinese ? 1 : 0;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Microsoft YaHei UI", 9.5F);
        BackColor = Color.White;
        ForeColor = Color.FromArgb(28, 40, 68);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        ClientSize = new Size(600, 462);
        var heading = Put(new Label(), "", 26, 19, 375, 40);
        heading.Font = new Font(Font.FontFamily, 18, FontStyle.Bold);
        language.SetBounds(435, 25, 136, 30);
        Controls.Add(language);
        var requirements = Put(new Label(), "", 28, 64, 555, 27);
        var location = Put(new Label(), "", 28, 102, 530, 23);
        Put(folder, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            @"Programs\TuneSeek"), 29, 129, 449, 29);
        Put(browse, "", 486, 126, 86, 31).Click += delegate {
            using (var pick = new FolderBrowserDialog { Description = Ui.Pick("请选择安装位置，程序将新建 TuneSeek 子目录。", "Choose a location for your TuneSeek folder.") })
                if (pick.ShowDialog(this) == DialogResult.OK)
                    folder.Text = string.Equals(Path.GetFileName(pick.SelectedPath), "TuneSeek", StringComparison.OrdinalIgnoreCase)
                        ? pick.SelectedPath : Path.Combine(pick.SelectedPath, "TuneSeek");
        };
        Put(shortcut, "", 29, 167, 192, 28).Checked = true;
        Put(cpu, "", 232, 167, 119, 28);
        Put(official, "", 366, 167, 205, 28);
        Put(status, "", 28, 207, 542, 24);
        status.AutoEllipsis = true;
        Put(progress, "", 29, 236, 542, 8).Maximum = 8;
        details.Multiline = details.ReadOnly = true;
        Put(details, "", 29, 258, 542, 124);
        details.BackColor = Color.FromArgb(246, 248, 253);
        details.BorderStyle = BorderStyle.FixedSingle;
        details.ScrollBars = ScrollBars.Vertical;
        Put(action, "", 414, 400, 157, 40);
        EventHandler localize = delegate {
            Ui.Chinese = language.SelectedIndex == 1;
            language.AccessibleName = Ui.Pick("安装语言", "Setup language");
            Text = Ui.Pick("安装 TuneSeek", "Install TuneSeek");
            heading.Text = Ui.Pick("TuneSeek  ·  拾音", "TuneSeek");
            requirements.Text = Ui.Pick("首次安装需联网下载运行库和约 5.14 GiB 模型，建议预留 20 GB。",
                "Setup downloads runtimes and 5.14 GiB of models. Allow 20 GB of free space.");
            location.Text = Ui.Pick("安装位置", "Installation folder");
            browse.Text = Ui.Pick("选择…", "Browse…");
            shortcut.Text = Ui.Pick("创建桌面快捷方式", "Create desktop shortcut");
            cpu.Text = Ui.Pick("仅使用 CPU", "CPU only");
            official.Text = Ui.Pick("优先使用官方源", "Prefer official sources");
            status.Text = Ui.Pick("默认自动检测显卡。下载中断后，选回原位置即可重试。",
                "Setup detects your GPU. To resume a download, choose the same folder.");
            action.Text = Ui.Pick("开始安装", "Install");
        };
        language.SelectedIndexChanged += localize;
        localize(this, EventArgs.Empty);
        action.BackColor = Color.FromArgb(52, 76, 144);
        action.ForeColor = Color.White;
        action.FlatStyle = FlatStyle.Flat;
        action.Click += Begin;
        AcceptButton = action;
        worker.ProgressChanged += (s, e) => UpdateOutput((string)e.UserState);
        worker.DoWork += (s, e) => {
            var options = (bool[])e.Argument;
            Package.Install(target, options[0], options[1], line => worker.ReportProgress(0, line));
        };
        worker.RunWorkerCompleted += Done;
        FormClosing += (s, e) => {
            if (worker.IsBusy && e.CloseReason == CloseReason.UserClosing) {
                e.Cancel = true;
                MessageBox.Show(this, Ui.Pick("正在写入运行环境，请等待当前安装结束。", "Please wait for setup to finish before closing this window."), Text);
            }
        };
    }

    void UpdateOutput(string line)
    {
        var match = Regex.Match(line, @"(?:步骤|Step) ([1-7])/7");
        if (match.Success) {
            progress.Value = int.Parse(match.Groups[1].Value);
            status.Text = line.Replace("[TuneSeek] ", "");
        }
        if (details.TextLength > 50000) details.Text = details.Text.Substring(details.TextLength - 26000);
        details.AppendText(line + Environment.NewLine);
    }

    void Begin(object sender, EventArgs args)
    {
        try {
            if (ready) {
                Process.Start(new ProcessStartInfo(Path.Combine(target, "start.bat")) {
                    WorkingDirectory = target, UseShellExecute = true });
                Close();
                return;
            }
            target = Package.CheckPath(folder.Text);
            language.Enabled = browse.Enabled = folder.Enabled = cpu.Enabled = official.Enabled = shortcut.Enabled = action.Enabled = false;
            progress.Value = 0;
            details.Clear();
            status.Text = Ui.Pick("正在核对安装目录并展开程序…", "Checking the folder and extracting files…");
            action.Text = Ui.Pick("安装中…", "Installing…");
            worker.RunWorkerAsync(new[] { cpu.Checked, official.Checked });
        } catch (Exception ex) { MessageBox.Show(this, ex.Message, Text); }
    }

    void Done(object sender, RunWorkerCompletedEventArgs e)
    {
        action.Enabled = true;
        if (e.Error != null) {
            language.Enabled = browse.Enabled = folder.Enabled = cpu.Enabled = official.Enabled = shortcut.Enabled = true;
            status.Text = Ui.Pick("安装未完成 · 请查看下方提示", "Setup could not finish. See the log below.");
            UpdateOutput(e.Error.Message);
            action.Text = Ui.Pick("重试", "Retry");
            return;
        }
        ready = true;
        progress.Value = progress.Maximum;
        status.Text = Ui.Pick("安装完成。以后可双击安装目录中的 start.bat。", "Setup complete. You can also run start.bat to open TuneSeek.");
        if (shortcut.Checked) {
            try { Package.Shortcut(target); }
            catch (Exception ex) { UpdateOutput(Ui.Pick("没有创建新快捷方式。", "No new desktop shortcut was created. ") + ex.Message); }
        }
        action.Text = Ui.Pick("打开 TuneSeek", "Open TuneSeek");
    }

    [STAThread]
    static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if (!Environment.Is64BitOperatingSystem) {
            MessageBox.Show(Ui.Pick("需要 64 位 Windows 10 或 11。", "TuneSeek requires 64-bit Windows 10 or 11."), "TuneSeek");
            return;
        }
        Application.Run(new Installer());
    }
}
