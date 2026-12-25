using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

// No renderer, network, task-state guesses, or console window. Run as the user.
internal static class CodexLauncher {
    private sealed class Configuration {
        public bool enabled { get; set; }
        public string executable { get; set; }
    }
    internal static bool IsDesktopPath(string path) {
        if (String.IsNullOrEmpty(path)) return false;
        path = path.Replace('/', '\\');
        return (path.EndsWith(@"\app\ChatGPT.exe", StringComparison.OrdinalIgnoreCase) ||
                path.EndsWith(@"\app\Codex.exe", StringComparison.OrdinalIgnoreCase)) &&
               (path.IndexOf(@"\OpenAI.Codex_", StringComparison.OrdinalIgnoreCase) >= 0 ||
                path.IndexOf(@"\OpenAI\Codex\", StringComparison.OrdinalIgnoreCase) >= 0);
    }

    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern IntPtr FindWindow(string className, string title);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("kernel32.dll")]
    private static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    private static extern bool QueryFullProcessImageName(IntPtr process, uint flags, StringBuilder path, ref int size);
    [DllImport("kernel32.dll")]
    private static extern bool GetProcessTimes(IntPtr process, out long created, out long exited, out long kernel, out long user);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);

    // Some .NET Framework process snapshots omit the packaged app. A matching
    // title is only a hint. Verify the binary and use the same PID/start key.
    private static string WindowIdentity(string title) {
        IntPtr window = FindWindow("Chrome_WidgetWin_1", title);
        uint pid;
        if (window == IntPtr.Zero || GetWindowThreadProcessId(window, out pid) == 0) return null;
        const uint ProcessQueryLimitedInformation = 0x1000;
        IntPtr process = OpenProcess(ProcessQueryLimitedInformation, false, pid);
        if (process == IntPtr.Zero) return null;
        try {
            var path = new StringBuilder(1024);
            int size = path.Capacity;
            long created, exited, kernel, user;
            if (!QueryFullProcessImageName(process, 0, path, ref size) || !IsDesktopPath(path.ToString()) ||
                !GetProcessTimes(process, out created, out exited, out kernel, out user)) return null;
            return pid + ":" + DateTime.FromFileTimeUtc(created).Ticks;
        } finally { CloseHandle(process); }
    }

    private static HashSet<string> DesktopWindows(HashSet<string> alive) {
        var windows = new HashSet<string>();
        string[] names = { "ChatGPT", "Codex" };
        foreach (string name in names) {
            foreach (Process p in Process.GetProcessesByName(name)) {
                using (p) { try {
                    if (!IsDesktopPath(p.MainModule.FileName)) continue;
                    var identity = p.Id + ":" + p.StartTime.ToUniversalTime().Ticks;
                    alive.Add(identity);
                    if (p.MainWindowHandle != IntPtr.Zero) windows.Add(identity);
                } catch { } }
            }
        }
        if (windows.Count == 0) {
            foreach (string title in names) {
                string identity = WindowIdentity(title);
                if (identity == null) continue;
                alive.Add(identity);
                windows.Add(identity);
            }
        }
        return windows;
    }
    private static bool PetRunning(string executable) {
        foreach (Process p in Process.GetProcessesByName(Path.GetFileNameWithoutExtension(executable))) {
            using (p) { try { if (String.Equals(p.MainModule.FileName, executable, StringComparison.OrdinalIgnoreCase)) return true; } catch { } }
        }
        return false;
    }
    private static bool Launch(Configuration config) {
        if (PetRunning(config.executable)) return true;
        try {
            var info = new ProcessStartInfo(config.executable, "--started-with-codex") {
                UseShellExecute = false, CreateNoWindow = true,
                WorkingDirectory = Path.GetDirectoryName(config.executable)
            };
            using (Process p = Process.Start(info)) { }
            return true;
        } catch { return false; }
    }
    private static Configuration Read(string file) {
        for (int attempt=0; attempt<3; attempt++) {
            if (!File.Exists(file)) return null;
            try {
                using (var stream=new FileStream(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))
                using (var reader=new StreamReader(stream)) {
                    var config=new JavaScriptSerializer().Deserialize<Configuration>(reader.ReadToEnd());
                    if(config!=null)return config;
                }
            } catch { }
            if(attempt<2) Thread.Sleep(20);
        }
        return null;
    }
    private static int Watch(string file) {
        var seen = new HashSet<string>();
        while (true) {
            var config = Read(file);
            if (config == null || !config.enabled || !File.Exists(config.executable)) return 0;
            var alive = new HashSet<string>();
            foreach (string identity in DesktopWindows(alive)) {
                if (!seen.Contains(identity) && Launch(config)) seen.Add(identity);
            }
            seen.RemoveWhere(identity => !alive.Contains(identity));
            Thread.Sleep(750);
        }
    }
    private static int SelfTest(string output) {
        bool packaged = IsDesktopPath(@"C:\Program Files\WindowsApps\OpenAI.Codex_1_x64\app\ChatGPT.exe");
        bool portable = IsDesktopPath(@"C:\Users\Example\AppData\Local\OpenAI\Codex\version\app\ChatGPT.exe");
        bool cliExcluded = !IsDesktopPath(@"C:\Users\Example\AppData\Local\OpenAI\Codex\bin\version\codex.exe");
        bool otherExcluded = !IsDesktopPath(@"C:\Other\ChatGPT.exe");
        bool renamed = IsDesktopPath(@"C:\Program Files\WindowsApps\OpenAI.Codex_2_x64\app\Codex.exe");
        bool bundledCliExcluded = !IsDesktopPath(@"C:\Program Files\WindowsApps\OpenAI.Codex_2_x64\app\resources\codex.exe");
        bool passed = packaged && portable && cliExcluded && otherExcluded && renamed && bundledCliExcluded;
        File.WriteAllText(output, new JavaScriptSerializer().Serialize(new { passed, packaged, portable, cliExcluded, otherExcluded, renamed, bundledCliExcluded }));
        return passed ? 0 : 1;
    }
    private static int Main(string[] args) {
        if (args.Length == 2 && args[0] == "--self-test") return SelfTest(args[1]);
        if (args.Length == 2 && args[0] == "--probe") {
            int windows = DesktopWindows(new HashSet<string>()).Count;
            File.WriteAllText(args[1],new JavaScriptSerializer().Serialize(new { officialDesktopWindows=windows, detected=windows>0 }));return windows>0?0:1;
        }
        if (args.Length != 2 || args[0] != "--watch") return 2;
        bool created;
        using (var mutex = new Mutex(true, "Local\\DeskfolkCodexCompanion-" + WindowsIdentity.GetCurrent().User.Value, out created)) {
            if (!created) return 0;
            return Watch(Path.GetFullPath(args[1]));
        }
    }
}
