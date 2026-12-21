// Jobs.exe: runs the server without a console window and puts it in the tray.
// Built by `npm run app` with the C# compiler that comes with Windows (C# 5, .NET Framework 4).

using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

static class Program {
  [STAThread]
  static void Main(string[] args) {
    bool background = Array.IndexOf(args, "--background") >= 0; // started with Windows: no page
    bool first;
    using (new Mutex(true, "Local\\JobsTool", out first))
    using (var openAsked = new EventWaitHandle(false, EventResetMode.AutoReset, "Local\\JobsTool-open")) {
      if (!first) { openAsked.Set(); return; } // already running: it opens the page, on whatever port it got
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      MenuTheme.FollowTaskbar();
      using (var tray = new Tray(!background, openAsked)) Application.Run();
    }
  }
}

sealed class Tray : IDisposable {
  const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";

  readonly string folder = Path.GetDirectoryName(Application.ExecutablePath);
  readonly NotifyIcon icon = new NotifyIcon();
  readonly Control ui = new Control(); // to get back to this thread from the server's events
  readonly MenuItem restartItem, startupItem;
  readonly List<string> output = new List<string>();
  readonly IntPtr job = KillWithMe.Create(); // the server stops even if this app is killed
  Process server;
  string address; // where the server listens, once it says so
  bool openWhenReady;
  bool reminderShown; // the last notification is a billing reminder: clicking it opens the dashboard

  public Tray(bool openPage, EventWaitHandle openAsked) {
    ui.CreateControl();
    openWhenReady = openPage;
    ThreadPool.RegisterWaitForSingleObject(openAsked, delegate { ui.BeginInvoke((Action)OpenPage); }, null, -1, false);

    // The Windows menu, not a WinForms one: it is drawn by Windows, so it looks like the others in the tray.
    var open = new MenuItem("Open Jobs", delegate { OpenPage(); }) { DefaultItem = true };
    restartItem = new MenuItem("Restart server", delegate { Start(); });
    startupItem = new MenuItem("Start with Windows", delegate { ToggleStartup(); });
    var menu = new ContextMenu(new[] {
      open, restartItem, new MenuItem("-"), startupItem, new MenuItem("-"),
      new MenuItem("Quit", delegate { Application.Exit(); }),
    });
    menu.Popup += delegate { startupItem.Checked = StartsWithWindows(); };

    using (var stream = typeof(Tray).Assembly.GetManifestResourceStream("jobs.ico"))
      icon.Icon = new Icon(stream, SystemInformation.SmallIconSize);
    icon.ContextMenu = menu;
    icon.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) OpenPage(); };
    icon.BalloonTipClicked += delegate { if (reminderShown) OpenPage("#dashboard"); };
    icon.Visible = true;
    Start();
  }

  void OpenPage() { OpenPage(""); }

  void OpenPage(string part) {
    if (address != null) { Process.Start(address + "/" + part); return; }
    openWhenReady = true; // opens as soon as the server is up
    if (server == null) Start();
  }

  void Start() {
    Stop();
    lock (output) output.Clear();
    address = null;
    Show("Jobs: starting…", "Restart server");
    if (!File.Exists(Path.Combine(folder, "server.js"))) { Fail("Jobs.exe must stay in the jobs-tool folder, next to server.js."); return; }

    var p = new Process();
    p.StartInfo = new ProcessStartInfo("node.exe", "server.js") {
      WorkingDirectory = folder, UseShellExecute = false, CreateNoWindow = true,
      RedirectStandardOutput = true, RedirectStandardError = true,
      StandardOutputEncoding = System.Text.Encoding.UTF8, StandardErrorEncoding = System.Text.Encoding.UTF8,
    };
    p.StartInfo.EnvironmentVariables["JOBS_TRAY"] = "1"; // so the server sends billing reminders here
    p.EnableRaisingEvents = true;
    p.OutputDataReceived += (s, e) => Line(p, e.Data);
    p.ErrorDataReceived += (s, e) => Line(p, e.Data);
    p.Exited += delegate { ui.BeginInvoke((Action)(() => Exited(p))); };
    try { p.Start(); } catch (Win32Exception) { Fail("Node.js was not found. Install it from nodejs.org, then choose Start server."); return; }
    KillWithMe.Add(job, p);
    server = p;
    p.BeginOutputReadLine();
    p.BeginErrorReadLine();
  }

  void Line(Process p, string text) {
    if (text == null) return;
    if (text.StartsWith("Jobs-notify: ")) { // a billing reminder: "title<TAB>text"
      string[] parts = text.Substring(13).Split(new[] { '\t' }, 2);
      ui.BeginInvoke((Action)(() => {
        if (p != server) return;
        reminderShown = true;
        icon.ShowBalloonTip(10000, parts[0], parts.Length > 1 && parts[1].Length > 0 ? parts[1] : " ", ToolTipIcon.Info);
      }));
      return;
    }
    lock (output) { output.Add(text); if (output.Count > 50) output.RemoveAt(0); }
    if (text.StartsWith("Jobs: http")) ui.BeginInvoke((Action)(() => {
      if (p != server) return;
      address = text.Substring(6).Trim();
      Show("Jobs: running on " + address.Replace("http://", ""), "Restart server");
      if (openWhenReady) { openWhenReady = false; OpenPage(); }
    }));
  }

  void Exited(Process p) {
    if (p != server) return; // stopped on purpose
    server = null;
    address = null;
    string last;
    lock (output) last = output.FindLast(l => l.Trim().Length > 0);
    Fail(last != null ? last.Trim() : "The server stopped.");
  }

  void Fail(string why) {
    Show("Jobs: stopped", "Start server");
    reminderShown = false;
    icon.ShowBalloonTip(8000, "Jobs stopped", why, ToolTipIcon.Warning);
  }

  void Show(string status, string restart) { icon.Text = status; restartItem.Text = restart; }

  void Stop() {
    var p = server;
    server = null;
    address = null;
    if (p == null) return;
    try { if (!p.HasExited) { p.Kill(); p.WaitForExit(5000); } } catch (InvalidOperationException) { } catch (Win32Exception) { }
    p.Dispose();
  }

  string StartupCommand { get { return "\"" + Application.ExecutablePath + "\" --background"; } }

  bool StartsWithWindows() {
    using (var key = Registry.CurrentUser.OpenSubKey(RunKey))
      return key != null && StartupCommand.Equals(key.GetValue("Jobs") as string, StringComparison.OrdinalIgnoreCase);
  }

  void ToggleStartup() {
    using (var key = Registry.CurrentUser.CreateSubKey(RunKey)) {
      if (StartsWithWindows()) key.DeleteValue("Jobs", false);
      else key.SetValue("Jobs", StartupCommand);
    }
  }

  public void Dispose() {
    Stop();
    icon.Visible = false;
    icon.Dispose();
    ui.Dispose();
  }
}

// Dark menus when the taskbar is dark. Windows has no public way to ask for this, so this uses
// the uxtheme functions that Windows' own apps use; where they are missing, menus stay light.
static class MenuTheme {
  [DllImport("uxtheme.dll", EntryPoint = "#135")] static extern int SetPreferredAppMode(int mode);
  [DllImport("uxtheme.dll", EntryPoint = "#136")] static extern void FlushMenuThemes();

  public static void FollowTaskbar() {
    Apply();
    SystemEvents.UserPreferenceChanged += delegate { Apply(); }; // switched in Settings while running
  }

  static void Apply() {
    try {
      using (var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize")) {
        bool light = key != null && Equals(key.GetValue("SystemUsesLightTheme"), 1);
        SetPreferredAppMode(light ? 3 : 2); // 3 = always light, 2 = always dark
        FlushMenuThemes();
      }
    } catch (EntryPointNotFoundException) { } catch (DllNotFoundException) { }
  }
}

// A Windows job object that ends its processes when this app ends, however it ends.
static class KillWithMe {
  [StructLayout(LayoutKind.Sequential)]
  struct BasicLimits {
    public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
    public uint LimitFlags;
    public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
    public uint ActiveProcessLimit;
    public UIntPtr Affinity;
    public uint PriorityClass, SchedulingClass;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct IoCounters { public ulong Reads, Writes, Others, ReadBytes, WriteBytes, OtherBytes; }
  [StructLayout(LayoutKind.Sequential)]
  struct ExtendedLimits {
    public BasicLimits Basic;
    public IoCounters Io;
    public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
  }

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
  [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref ExtendedLimits info, int length);
  [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

  public static IntPtr Create() {
    var job = CreateJobObject(IntPtr.Zero, null);
    var limits = new ExtendedLimits();
    limits.Basic.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(ExtendedLimits)));
    return job; // closed by Windows when this app ends
  }

  public static void Add(IntPtr job, Process p) { AssignProcessToJobObject(job, p.Handle); }
}
