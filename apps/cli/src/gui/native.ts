import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { mpuiHome, runCommand } from "@mpui/core";

/**
 * Native GUI for MPUI on Windows: real Win32/.NET windows compiled on the go
 * from C# source embedded here, using the csc.exe compiler that ships with the
 * .NET Framework on every modern Windows. No browser engine, no PowerShell.
 *
 * The compiled executables are cached in `<home>/gui/` and recompiled only
 * when the embedded source changes.
 */

function findCsc(): string | undefined {
  if (process.platform !== "win32") return undefined;
  const win = process.env.WINDIR ?? "C:\\Windows";
  const candidates = [
    path.join(win, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe"),
    path.join(win, "Microsoft.NET", "Framework", "v4.0.30319", "csc.exe"),
  ];
  return candidates.find((file) => existsSync(file));
}

// ---------------------------------------------------------------------------
// Shared C# building blocks (kept C# 4 compatible: no string interpolation,
// no null-conditional operators — csc from the .NET Framework is C# 5 max).
// ---------------------------------------------------------------------------

const CS_COMMON = `
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Net;
using System.Text;
using System.Windows.Forms;
using System.Web.Script.Serialization;

public class MpuiAppStatus { public string id; public string name; public string phase; public string message; }
public class MpuiState { public string title; public string phase; public List<MpuiAppStatus> apps; public int overallPercent; public string message; public bool ok; }
public class MpuiCatalogEntry { public string id; public string name; public string vendor; public string description; public List<string> categories; public List<string> platforms; }
public class MpuiCatalog { public List<MpuiCatalogEntry> apps; public string source; }
public class MpuiCacheEntry { public string id; public string version; }
public class MpuiCacheInfo { public int count; public long bytes; public List<MpuiCacheEntry> entries; }
public class MpuiUpdateInfo { public bool updateAvailable; public string latest; }
public class MpuiAppInfo { public string app; public string version; public string catalogSource; public MpuiCacheInfo cache; public MpuiUpdateInfo update; }

public class MpuiTheme {
  public static readonly Color Accent = Color.FromArgb(79, 70, 229);
  public static readonly Color Muted = Color.FromArgb(100, 100, 115);
  public static Label Label(string text, int x, int y, int size, FontStyle style, Color color) {
    Label l = new Label();
    l.Text = text; l.Location = new Point(x, y); l.AutoSize = true;
    l.Font = new Font("Segoe UI", size, style); l.ForeColor = color;
    return l;
  }
  public static Button Button(string text, int x, int y, int w, int h, bool primary) {
    Button b = new Button();
    b.Text = text; b.Location = new Point(x, y); b.Size = new Size(w, h);
    b.FlatStyle = FlatStyle.Flat; b.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
    if (primary) { b.BackColor = Accent; b.ForeColor = Color.White; }
    else { b.BackColor = Color.White; b.ForeColor = Color.FromArgb(30, 30, 40); b.FlatAppearance.BorderColor = Color.FromArgb(220, 220, 235); }
    return b;
  }
  public static string IconFor(string phase) {
    if (phase == "done") return "\\u2713";
    if (phase == "failed") return "\\u2717";
    if (phase == "skipped") return "\\u2013";
    if (phase == "installing" || phase == "downloading") return "\\u25CF";
    return "\\u25CB";
  }
  public static void ApplyState(MpuiState s, Label title, Label sub, ListBox list, ProgressBar bar, Label status) {
    if (s == null) return;
    if (s.title != null && s.title.Length > 0) title.Text = s.title;
    object[] lines = new object[s.apps == null ? 0 : s.apps.Count];
    for (int i = 0; i < lines.Length; i++) {
      MpuiAppStatus a = s.apps[i];
      string msg = (a.message != null && a.message.Length > 0) ? "  -  " + a.message : "";
      lines[i] = IconFor(a.phase) + "  " + a.name + msg;
    }
    list.BeginUpdate(); list.Items.Clear(); list.Items.AddRange(lines); list.EndUpdate();
    int pct = Math.Max(0, Math.Min(100, s.overallPercent));
    bar.Value = pct;
    status.Text = (s.message == null ? "" : s.message) + " (" + pct + "%)";
    if ("done".Equals(s.phase)) {
      sub.Text = s.ok ? "All apps installed successfully." : "Finished with errors - see the list for details.";
    }
  }
}

public class MpuiJson {
  private static readonly JavaScriptSerializer J = new JavaScriptSerializer();
  public static MpuiState State(string json) { return J.Deserialize<MpuiState>(json); }
  public static MpuiCatalog Catalog(string json) { return J.Deserialize<MpuiCatalog>(json); }
  public static MpuiAppInfo Info(string json) { return J.Deserialize<MpuiAppInfo>(json); }
  public static string Body(string[] ids, bool cache) {
    StringBuilder sb = new StringBuilder("{\\"ids\\":[");
    for (int i = 0; i < ids.Length; i++) {
      if (i > 0) sb.Append(",");
      sb.Append("\\"").Append(ids[i]).Append("\\"");
    }
    sb.Append("],\\"cache\\":").Append(cache ? "true" : "false");
    return sb.Append("}").ToString();
  }
  public static string Get(string url) {
    WebClient wc = new WebClient(); wc.Encoding = Encoding.UTF8;
    try { return wc.DownloadString(url); } finally { wc.Dispose(); }
  }
  public static string Post(string url, string body) {
    WebClient wc = new WebClient(); wc.Encoding = Encoding.UTF8;
    wc.Headers[HttpRequestHeader.ContentType] = "application/json";
    try { return wc.UploadString(url, "POST", body); } finally { wc.Dispose(); }
  }
}
`;

const CS_INSTALLER_GUI = `
public class MpuiInstallerGui : Form {
  private Label title; private Label sub; private Label status;
  private ListBox list; private ProgressBar bar;
  private Button close; private Button installBtn;
  private CheckBox cacheCheck;
  private Timer timer; private string stateFile; private string goFile;
  private bool done; private bool started;

  public MpuiInstallerGui(string stateFile, string goFile, bool cacheDefault) {
    this.stateFile = stateFile;
    this.goFile = goFile;
    Text = "MPUI Installer";
    Size = new Size(560, 470); MinimumSize = new Size(460, 380);
    ClientSize = new Size(544, 436);
    StartPosition = FormStartPosition.CenterScreen;
    FormBorderStyle = FormBorderStyle.Sizable;
    AutoScaleMode = AutoScaleMode.Font;
    BackColor = Color.White;

    int W = ClientSize.Width;
    int H = ClientSize.Height;

    Panel head = new Panel();
    head.Dock = DockStyle.Top; head.Height = 88; head.BackColor = MpuiTheme.Accent;
    title = MpuiTheme.Label("MPUI Installer", 18, 12, 14, FontStyle.Bold, Color.White);
    sub = MpuiTheme.Label("Review the selection, then click Install.", 20, 52, 9, FontStyle.Regular, Color.FromArgb(210, 210, 255));
    head.Controls.Add(title); head.Controls.Add(sub);

    list = new ListBox();
    list.Location = new Point(16, 104);
    list.Size = new Size(W - 32, H - 236);
    list.Font = new Font("Segoe UI", 10); list.BorderStyle = BorderStyle.None;
    list.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;

    cacheCheck = new CheckBox();
    cacheCheck.Text = "Cache installers for offline use";
    cacheCheck.Checked = cacheDefault;
    cacheCheck.Location = new Point(16, H - 126);
    cacheCheck.Size = new Size(340, 22);
    cacheCheck.Font = new Font("Segoe UI", 9f, FontStyle.Regular);
    cacheCheck.ForeColor = MpuiTheme.Muted;
    cacheCheck.Anchor = AnchorStyles.Bottom | AnchorStyles.Left;

    bar = new ProgressBar();
    bar.Location = new Point(16, H - 84);
    bar.Size = new Size(W - 32, 20);
    bar.Anchor = AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;

    status = MpuiTheme.Label("", 16, H - 56, 9, FontStyle.Regular, MpuiTheme.Muted);
    status.Anchor = AnchorStyles.Bottom | AnchorStyles.Left;

    installBtn = MpuiTheme.Button("Install", W - 286, H - 44, 130, 34, true);
    installBtn.Anchor = AnchorStyles.Bottom | AnchorStyles.Right;
    installBtn.Click += delegate {
      if (started) return;
      started = true;
      try {
        System.IO.File.WriteAllText(goFile, "{\\"cache\\":" + (cacheCheck.Checked ? "true" : "false") + "}");
      } catch { }
      installBtn.Visible = false;
      cacheCheck.Visible = false;
      sub.Text = "Installing... this window can be closed once the run finishes.";
    };

    close = MpuiTheme.Button("Close", W - 146, H - 44, 130, 34, false);
    close.Anchor = AnchorStyles.Bottom | AnchorStyles.Right;
    close.Click += delegate { Close(); };

    Controls.Add(head); Controls.Add(list); Controls.Add(cacheCheck);
    Controls.Add(bar); Controls.Add(status); Controls.Add(installBtn); Controls.Add(close);

    timer = new Timer(); timer.Interval = 300;
    timer.Tick += delegate { Poll(); };
    timer.Start();
  }

  private void Poll() {
    try {
      MpuiState s = MpuiJson.State(System.IO.File.ReadAllText(stateFile));
      MpuiTheme.ApplyState(s, title, sub, list, bar, status);
      if (s == null) return;
      bool waiting = "waiting".Equals(s.phase);
      if (waiting) {
        installBtn.Enabled = true;
        cacheCheck.Enabled = true;
        sub.Text = "Review the selection, then click Install.";
      }
      if ("done".Equals(s.phase)) {
        if (!done) {
          done = true;
          timer.Stop();
          close.Enabled = true;
          installBtn.Visible = false;
          cacheCheck.Visible = false;
        }
      }
    } catch { }
  }

  [STAThread]
  public static void Main(string[] args) {
    Application.EnableVisualStyles();
    Application.SetCompatibleTextRenderingDefault(false);
    string state = args.Length > 0 ? args[0] : "state.json";
    string go = args.Length > 1 ? args[1] : state + ".go";
    bool cacheDefault = args.Length < 3 || !"0".Equals(args[2]);
    Application.Run(new MpuiInstallerGui(state, go, cacheDefault));
  }
}
`;

const CS_APP_GUI = `
public class MpuiAppGui : Form {
  private Label title; private Label sub; private Label status; private Label desc; private Label hint;
  private CheckedListBox apps; private TextBox search;
  private CheckBox cacheCheck;
  private ListBox log; private ProgressBar bar;
  private Button install; private Button cache; private Button close;
  private Timer timer;
  private string baseUrl; private bool busy; private bool done;
  private string infoText = ""; private bool infoLoaded;
  private Dictionary<string, string> cached = new Dictionary<string, string>();
  private List<MpuiCatalogEntry> entries = new List<MpuiCatalogEntry>();

  public MpuiAppGui(string baseUrl) {
    this.baseUrl = baseUrl;
    Text = "MPUI - Multi Platform Universal Installer";
    Size = new Size(760, 600); StartPosition = FormStartPosition.CenterScreen;
    ClientSize = new Size(744, 568);
    MinimumSize = new Size(700, 520); BackColor = Color.White;
    AutoScaleMode = AutoScaleMode.Font;

    int W = ClientSize.Width;
    int H = ClientSize.Height;

    Panel head = new Panel();
    head.Dock = DockStyle.Top; head.Height = 88; head.BackColor = MpuiTheme.Accent;
    title = MpuiTheme.Label("MPUI", 18, 12, 14, FontStyle.Bold, Color.White);
    sub = MpuiTheme.Label("Select apps to install or cache on this computer.", 20, 52, 9, FontStyle.Regular, Color.FromArgb(210, 210, 255));
    head.Controls.Add(title); head.Controls.Add(sub);

    search = new TextBox();
    search.Location = new Point(16, 104); search.Size = new Size(360, 24);
    search.Font = new Font("Segoe UI", 10);
    search.Anchor = AnchorStyles.Top | AnchorStyles.Left;
    search.TextChanged += delegate { FillApps(search.Text); };

    apps = new CheckedListBox();
    apps.Location = new Point(16, 138);
    apps.Size = new Size(360, H - 254);
    apps.Font = new Font("Segoe UI", 10); apps.IntegralHeight = false;
    apps.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left;
    apps.SelectedIndexChanged += delegate {
      int i = apps.SelectedIndex;
      desc.Text = (i >= 0 && i < entries.Count) ? entries[i].description : "";
    };

    desc = MpuiTheme.Label("", W - 348, 104, 9, FontStyle.Regular, MpuiTheme.Muted);
    desc.MaximumSize = new Size(330, 0);
    desc.Anchor = AnchorStyles.Top | AnchorStyles.Right;

    install = MpuiTheme.Button("Install on this PC", W - 348, 200, 330, 42, true);
    install.Anchor = AnchorStyles.Top | AnchorStyles.Right;
    cache = MpuiTheme.Button("Cache only", W - 348, 252, 330, 42, false);
    cache.Anchor = AnchorStyles.Top | AnchorStyles.Right;

    cacheCheck = new CheckBox();
    cacheCheck.Text = "Cache installers for offline use";
    cacheCheck.Checked = true;
    cacheCheck.Location = new Point(W - 346, 306);
    cacheCheck.Size = new Size(330, 22);
    cacheCheck.Font = new Font("Segoe UI", 9f, FontStyle.Regular);
    cacheCheck.ForeColor = MpuiTheme.Muted;
    cacheCheck.Anchor = AnchorStyles.Top | AnchorStyles.Right;

    hint = MpuiTheme.Label("Keeps the installers after install for offline re-installs.", W - 348, 330, 8, FontStyle.Italic, MpuiTheme.Muted);
    hint.MaximumSize = new Size(330, 0);
    hint.Anchor = AnchorStyles.Top | AnchorStyles.Right;

    install.Click += delegate { StartJob(baseUrl + "/api/install"); };
    cache.Click += delegate { StartJob(baseUrl + "/api/download"); };
    // "Cache only" is meaningless when caching is turned off.
    cacheCheck.CheckedChanged += delegate { cache.Enabled = cacheCheck.Checked; };

    log = new ListBox();
    log.Location = new Point(16, H - 112);
    log.Size = new Size(W - 32, 56);
    log.Font = new Font("Segoe UI", 9); log.BorderStyle = BorderStyle.None;
    log.Anchor = AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;

    bar = new ProgressBar();
    bar.Location = new Point(16, H - 48);
    bar.Size = new Size(W - 156, 20);
    bar.Anchor = AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;

    status = MpuiTheme.Label("", 16, H - 24, 9, FontStyle.Regular, MpuiTheme.Muted);
    status.Anchor = AnchorStyles.Bottom | AnchorStyles.Left;

    close = MpuiTheme.Button("Close", W - 136, H - 52, 120, 34, false);
    close.Anchor = AnchorStyles.Bottom | AnchorStyles.Right;
    close.Click += delegate { Close(); };

    Controls.Add(head); Controls.Add(search); Controls.Add(apps); Controls.Add(desc);
    Controls.Add(install); Controls.Add(cache); Controls.Add(cacheCheck); Controls.Add(hint);
    Controls.Add(log); Controls.Add(bar);
    Controls.Add(status); Controls.Add(close);

    timer = new Timer(); timer.Interval = 500;
    timer.Tick += delegate { Poll(); };

    LoadCatalog();
  }

  private void LoadCatalog() {
    try {
      MpuiCatalog c = MpuiJson.Catalog(MpuiJson.Get(baseUrl + "/api/catalog"));
      entries = c.apps;
      FillApps("");
    } catch (Exception e) {
      desc.Text = "Could not load the catalog: " + e.Message;
    }
    RefreshInfo();
  }

  /** Startup status: what is cached, whether an update exists, online state. */
  private void RefreshInfo() {
    try {
      MpuiAppInfo info = MpuiJson.Info(MpuiJson.Get(baseUrl + "/api/app"));
      double mb = info.cache == null ? 0.0 : info.cache.bytes / 1048576.0;
      int n = info.cache == null ? 0 : info.cache.count;
      cached.Clear();
      if (info.cache != null && info.cache.entries != null) {
        foreach (MpuiCacheEntry ce in info.cache.entries) cached[ce.id] = ce.version;
      }
      string text = n + " installers cached (" + mb.ToString("0.0") + " MB)";
      if (info.update != null && info.update.updateAvailable) {
        text += "   -   update available: v" + info.update.latest + "  (mpui self-update)";
      }
      if ("snapshot".Equals(info.catalogSource)) {
        text += "   -   offline: using cached catalog";
      }
      infoText = text;
      infoLoaded = true;
      if (!busy && !done) sub.Text = text;
      FillApps(search.Text);
    } catch { }
  }

  private void FillApps(string filter) {
    // Preserve ticked selections across re-renders (search, job refresh).
    List<string> checkedIds = new List<string>();
    foreach (int idx in apps.CheckedIndices) {
      string raw = (string)apps.Items[idx];
      int p = raw.LastIndexOf('(');
      if (p >= 0) checkedIds.Add(raw.Substring(p + 1, raw.Length - p - 2));
    }

    apps.BeginUpdate(); apps.Items.Clear();
    string f = (filter == null ? "" : filter.ToLower());
    for (int i = 0; i < entries.Count; i++) {
      MpuiCatalogEntry e = entries[i];
      string hay = (e.id + " " + e.name + " " + (e.description == null ? "" : e.description)).ToLower();
      if (f.Length == 0 || hay.IndexOf(f) >= 0) {
        string mark = cached.ContainsKey(e.id) ? "\\u2713  " : "";
        apps.Items.Add(mark + e.name + "  (" + e.id + ")");
        if (checkedIds.Contains(e.id)) apps.SetItemChecked(apps.Items.Count - 1, true);
      }
    }
    apps.EndUpdate();
  }

  private void StartJob(string url) {
    if (busy) return;
    List<string> ids = new List<string>();
    foreach (int idx in apps.CheckedIndices) {
      string raw = (string)apps.Items[idx];
      int p = raw.LastIndexOf('(');
      if (p >= 0) ids.Add(raw.Substring(p + 1, raw.Length - p - 2));
    }
    if (ids.Count == 0) { status.Text = "Select at least one app first."; return; }
    busy = true; done = false;
    install.Enabled = false; cache.Enabled = false;
    status.Text = "Working...";
    try {
      MpuiJson.Post(url, MpuiJson.Body(ids.ToArray(), cacheCheck.Checked));
      timer.Start();
    } catch (Exception e) {
      busy = false; install.Enabled = true; cache.Enabled = true;
      status.Text = e.Message;
    }
  }

  private void Poll() {
    if (!infoLoaded) RefreshInfo();
    try {
      MpuiState s = MpuiJson.State(MpuiJson.Get(baseUrl + "/api/status"));
      if (s == null || s.apps == null) return;
      MpuiTheme.ApplyState(s, title, sub, log, bar, status);
      if ("done".Equals(s.phase)) {
        // Keep the cached/update info visible next to the job summary.
        if (infoText.Length > 0) sub.Text = sub.Text + "   |   " + infoText;
        timer.Stop(); busy = false;
        install.Enabled = true; cache.Enabled = true;
        // Refresh the ✓ marks (newly cached apps) and the status line.
        infoLoaded = false;
        RefreshInfo();
      }
    } catch { }
  }

  [STAThread]
  public static void Main(string[] args) {
    Application.EnableVisualStyles();
    Application.SetCompatibleTextRenderingDefault(false);
    Application.Run(new MpuiAppGui(args.Length > 0 ? args[0] : "http://127.0.0.1:8080"));
  }
}
`;

const TEMPLATES = {
  installer: { source: CS_INSTALLER_GUI, exe: "MPUI.InstallerGui.exe" },
  app: { source: CS_APP_GUI, exe: "MPUI.AppGui.exe" },
} as const;

export type NativeGuiKind = keyof typeof TEMPLATES;

/** Compile (and cache) a native GUI executable. Returns undefined without csc. */
export async function compileNativeGui(
  kind: NativeGuiKind,
): Promise<string | undefined> {
  const csc = findCsc();
  if (!csc) return undefined;

  const dir = path.join(mpuiHome(), "gui");
  await fs.mkdir(dir, { recursive: true });
  const exe = path.join(dir, TEMPLATES[kind].exe);
  const src = path.join(dir, `${kind}.cs`);
  const source = CS_COMMON + TEMPLATES[kind].source;

  // Recompile when the embedded source changed or the exe is missing.
  const sourceText = `\uFEFF${source}`;
  let stale = !existsSync(exe);
  try {
    const existing = await fs.readFile(src, "utf8");
    if (existing !== sourceText) {
      await fs.writeFile(src, sourceText, "utf8");
      stale = true;
    }
  } catch {
    await fs.writeFile(src, sourceText, "utf8");
    stale = true;
  }
  if (!stale) {
    try {
      const srcStat = await fs.stat(src);
      const exeStat = await fs.stat(exe);
      stale = srcStat.mtimeMs > exeStat.mtimeMs;
    } catch {
      stale = true;
    }
  }
  if (stale) {
    await runCommand(
      csc,
      [
        "/nologo",
        "/target:winexe",
        `/out:${exe}`,
        "/r:System.Windows.Forms.dll",
        "/r:System.Drawing.dll",
        "/r:System.Web.Extensions.dll",
        "/r:System.dll",
        src,
      ],
      { capture: true },
    );
    if (!existsSync(exe)) return undefined;
  }
  return exe;
}

/** Launch a compiled native GUI. Returns the pid, or undefined on failure. */
export function launchNativeGui(
  exe: string,
  args: string[],
): number | undefined {
  try {
    const child = spawn(exe, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });
    child.unref();
    return child.pid;
  } catch {
    return undefined;
  }
}

/** Wait until a launched GUI window is closed (polls the process). */
export async function waitForGui(pid: number): Promise<void> {
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch {
      return; // gone
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}
