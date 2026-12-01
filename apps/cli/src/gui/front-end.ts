import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import type { GuiState } from "@mpui/core";

/**
 * GUI front-ends for the bundled (generated) installer:
 *  - Windows: native WinForms window rendered by the built-in PowerShell
 *  - macOS/Linux: the same UI in a local browser window
 * Both poll a JSON state document that the engine rewrites as it installs.
 */

export interface GuiHandle {
  /** Point the front-end at the newest state (rewrites the state file). */
  refresh(state: GuiState): Promise<void>;
  /** Tell the front-end the run is finished (keeps the window open). */
  close(): Promise<void>;
}

export function guiStateFile(): string {
  return path.join(os.tmpdir(), `mpui-gui-${process.pid}-${Date.now()}.json`);
}

/** Windows: PowerShell WinForms window. */
export function buildWindowsGuiScript(stateFile: string): string {
  return `
param([string]$StateFile = '${stateFile.replace(/'/g, "''")}')
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = 'MPUI Installer'
$form.Size = New-Object System.Drawing.Size(540, 440)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedSingle'
$form.MaximizeBox = $false
$form.BackColor = [System.Drawing.Color]::White

$header = New-Object System.Windows.Forms.Panel
$header.Dock = 'Top'
$header.Height = 78
$header.BackColor = [System.Drawing.Color]::FromArgb(79, 70, 229)

$title = New-Object System.Windows.Forms.Label
$title.Text = 'MPUI Installer'
$title.ForeColor = [System.Drawing.Color]::White
$title.Font = New-Object System.Drawing.Font('Segoe UI', 14, [System.Drawing.FontStyle]::Bold)
$title.AutoSize = $true
$title.Location = New-Object System.Drawing.Point(18, 14)

$subtitle = New-Object System.Windows.Forms.Label
$subtitle.Text = 'Preparing…'
$subtitle.ForeColor = [System.Drawing.Color]::FromArgb(210, 210, 255)
$subtitle.AutoSize = $true
$subtitle.Font = New-Object System.Drawing.Font('Segoe UI', 9)
$subtitle.Location = New-Object System.Drawing.Point(20, 48)

$header.Controls.Add($title)
$header.Controls.Add($subtitle)

$list = New-Object System.Windows.Forms.ListBox
$list.Location = New-Object System.Drawing.Point(16, 94)
$list.Size = New-Object System.Drawing.Size(508, 224)
$list.Font = New-Object System.Drawing.Font('Segoe UI', 10)
$list.BorderStyle = 'None'
$list.BackColor = [System.Drawing.Color]::White

$progress = New-Object System.Windows.Forms.ProgressBar
$progress.Location = New-Object System.Drawing.Point(16, 328)
$progress.Size = New-Object System.Drawing.Size(508, 20)
$progress.Style = 'Continuous'

$status = New-Object System.Windows.Forms.Label
$status.Text = ''
$status.Location = New-Object System.Drawing.Point(16, 354)
$status.Size = New-Object System.Drawing.Size(508, 20)
$status.Font = New-Object System.Drawing.Font('Segoe UI', 9)
$status.ForeColor = [System.Drawing.Color]::FromArgb(100, 100, 115)

$closeBtn = New-Object System.Windows.Forms.Button
$closeBtn.Text = 'Close'
$closeBtn.Size = New-Object System.Drawing.Size(120, 34)
$closeBtn.Location = New-Object System.Drawing.Point(404, 378)
$closeBtn.Enabled = $false
$closeBtn.BackColor = [System.Drawing.Color]::FromArgb(79, 70, 229)
$closeBtn.ForeColor = [System.Drawing.Color]::White
$closeBtn.FlatStyle = 'Flat'
$closeBtn.Add_Click({ $form.Close() })

$form.Controls.Add($header)
$form.Controls.Add($list)
$form.Controls.Add($progress)
$form.Controls.Add($status)
$form.Controls.Add($closeBtn)

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 300
$timer.Add_Tick({
    try {
        $state = Get-Content -Path $StateFile -Raw -ErrorAction Stop | ConvertFrom-Json
        if ($null -eq $state) { return }

        $items = @($state.apps)
        $form.SuspendLayout()
        $list.BeginUpdate()
        $list.Items.Clear()
        foreach ($a in $items) {
            switch ($a.phase) {
                'done'      { $icon = [string][char]0x2713 }
                'failed'    { $icon = [string][char]0x2717 }
                'skipped'   { $icon = [string][char]0x2013 }
                'installing'{ $icon = [string][char]0x25CF }
                'downloading'{ $icon = [string][char]0x25CF }
                default     { $icon = [string][char]0x25CB }
            }
            $line = "$icon  $($a.name)"
            if ($a.message) { $line = "$line  -  $($a.message)" }
            [void]$list.Items.Add($line)
        }
        $list.EndUpdate()
        $form.ResumeLayout()

        $progress.Value = [Math]::Max(0, [Math]::Min(100, [int]$state.overallPercent))
        $status.Text = [string]$state.message
        $title.Text = [string]$state.title

        if ($state.phase -eq 'done') {
            $timer.Stop()
            $closeBtn.Enabled = $true
            if ($state.ok) {
                $subtitle.Text = 'All apps installed successfully.'
            } else {
                $subtitle.Text = 'Finished with errors - see the list for details.'
            }
        }
    } catch { }
})
$timer.Start()
[void]$form.ShowDialog()
`.trim();
}

/** macOS/Linux: self-contained progress page served from localhost. */
function buildBrowserGuiHtml(): string {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>MPUI Installer</title>
<style>
  body { font-family: "Segoe UI", system-ui, sans-serif; background: #f7f7fb; color: #16161d; margin: 0; }
  .head { background: #4f46e5; color: #fff; padding: 22px 28px; }
  .head h1 { margin: 0; font-size: 20px; }
  .head p { margin: 6px 0 0; opacity: .85; font-size: 13px; }
  .card { background: #fff; border: 1px solid #e4e4ee; border-radius: 12px; margin: 20px auto; max-width: 560px; padding: 18px 22px; }
  ul { list-style: none; padding: 0; margin: 0; }
  li { display: flex; gap: 10px; padding: 8px 0; border-bottom: 1px solid #f0f0f6; font-size: 14px; }
  li:last-child { border-bottom: none; }
  .msg { color: #6b6b7b; font-size: 12px; margin-left: auto; text-align: right; }
  .bar { background: #e4e4ee; height: 10px; border-radius: 999px; overflow: hidden; margin: 14px 0 8px; }
  .bar i { display: block; height: 100%; background: #4f46e5; width: 0; transition: width .3s; }
  .status { color: #6b6b7b; font-size: 13px; }
  .ok { color: #16a34a; } .err { color: #b91c1c; } .wait { color: #9a9aab; }
</style></head>
<body>
  <div class="head"><h1 id="title">MPUI Installer</h1><p id="subtitle">Installing…</p></div>
  <div class="card">
    <ul id="apps"></ul>
    <div class="bar"><i id="fill"></i></div>
    <div class="status" id="status">Preparing…</div>
  </div>
<script>
  const icons = { done: "✓", failed: "✗", skipped: "–", installing: "●", downloading: "●", resolving: "○", waiting: "○" };
  const cls = { done: "ok", failed: "err", waiting: "wait", resolving: "wait" };
  async function tick() {
    try {
      const s = await (await fetch("/state.json?_=" + Date.now())).json();
      document.getElementById("title").textContent = s.title;
      document.getElementById("fill").style.width = s.overallPercent + "%";
      document.getElementById("status").textContent = s.message;
      document.getElementById("apps").innerHTML = s.apps.map(a =>
        '<li><span class="' + (cls[a.phase] || "") + '">' + (icons[a.phase] || "○") + "</span><span>" +
        a.name + '</span><span class="msg">' + (a.message || "") + "</span></li>").join("");
      if (s.phase === "done") {
        document.getElementById("subtitle").textContent =
          s.ok ? "All apps installed successfully." : "Finished with errors — see the list for details.";
      }
    } catch (e) { }
  }
  setInterval(tick, 300);
  tick();
</script>
</body></html>`;
}

export async function launchInstallerGui(options: {
  stateFile: string;
  title: string;
}): Promise<GuiHandle | null> {
  // Atomic, serialized writes: refresh() may be called in bursts and readers
  // poll every 300ms — they must never see a half-written document.
  let queue: Promise<void> = Promise.resolve();
  const enqueueWrite = (file: string, state: GuiState): Promise<void> => {
    const job = async () => {
      const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(state), "utf8");
      await fs.rename(tmp, file);
    };
    queue = queue.then(job, job);
    return queue;
  };
  const write = (state: GuiState) => enqueueWrite(options.stateFile, state);

  if (process.platform === "win32") {
    try {
      const scriptPath = path.join(
        os.tmpdir(),
        `mpui-gui-${process.pid}.ps1`,
      );
      const script = buildWindowsGuiScript(options.stateFile);
      // UTF-8 BOM: PowerShell 5.1 otherwise parses the script as ANSI and
      // any non-ASCII byte can silently break it.
      await fs.writeFile(scriptPath, `\uFEFF${script}`, "utf8");

      const logFile = path.join(os.tmpdir(), "mpui-gui.log");
      const log = (line: string) =>
        fs.appendFile(
          logFile,
          `[${new Date().toISOString()}] ${line}\n`,
          "utf8",
        ).catch(() => {});

      const child = spawn(
        "powershell",
        [
          "-NoProfile",
          "-STA",
          "-ExecutionPolicy",
          "Bypass",
          "-WindowStyle",
          "Hidden",
          "-File",
          scriptPath,
          "-StateFile",
          options.stateFile,
        ],
        { stdio: ["ignore", "ignore", "pipe"], windowsHide: true },
      );
      void log(`gui: launched powershell pid=${child.pid} script=${scriptPath}`);
      child.stderr?.on("data", (data: Buffer) =>
        void log(`gui: powershell stderr: ${String(data).trim()}`),
      );
      child.on("error", (error) => void log(`gui: spawn error: ${error.message}`));
      child.on("exit", (code) => void log(`gui: powershell exited code=${code}`));
      return {
        refresh: write,
        // The window stays open with the final summary until the user closes
        // it — never overwrite the state here.
        close: async () => {},
      };
    } catch {
      return null;
    }
  }

  // macOS/Linux: local progress page in the default browser.
  try {
    const { startStaticServer } = await import("../static-server.js");
    const root = path.join(os.tmpdir(), `mpui-gui-${process.pid}`);
    await fs.mkdir(root, { recursive: true });
    await fs.writeFile(path.join(root, "index.html"), buildBrowserGuiHtml(), "utf8");
    const server = await startStaticServer(root, 0);
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const url = `http://127.0.0.1:${port}`;

    const stateJson = path.join(root, "state.json");
    const writeBridge = (state: GuiState) => enqueueWrite(stateJson, state);

    const opener =
      process.platform === "darwin"
        ? { cmd: "open", args: [url] }
        : { cmd: "xdg-open", args: [url] };
    spawn(opener.cmd, opener.args, { detached: true, stdio: "ignore" }).unref();

    return {
      refresh: writeBridge,
      // Keep serving the final summary; the user closes the tab themselves.
      close: async () => {},
    };
  } catch {
    return null;
  }
}
