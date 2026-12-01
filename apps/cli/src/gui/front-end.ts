import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { getAsset, isSea } from "node:sea";
import type { GuiState } from "@mpui/core";
import { startStaticServer } from "../static-server.js";

/**
 * Installer GUI front-end: the standalone installer-ui.html page (TypeScript,
 * built by the mpui-web repo — also used as a website and by the PHP backend)
 * served from localhost with a `state.json` the engine rewrites as it installs.
 *
 * The page is opened as a chrome-less application window via Edge/Chrome
 * --app= mode, falling back to the default browser. No PowerShell involved.
 */

export interface GuiHandle {
  refresh(state: GuiState): Promise<void>;
  close(): Promise<void>;
}

export function guiStateFile(): string {
  return path.join(os.tmpdir(), `mpui-gui-${process.pid}-${Date.now()}.json`);
}

const FALLBACK_HTML = `<!doctype html><html><head><meta charset="utf-8"><title>MPUI Installer</title>
<style>body{font-family:system-ui,sans-serif;background:#f7f7fb;color:#16161d;margin:0}
.head{background:#4f46e5;color:#fff;padding:20px 26px}.head h1{margin:0;font-size:19px}
.head p{margin:6px 0 0;opacity:.85;font-size:13px}.card{background:#fff;border:1px solid #e4e4ee;
border-radius:12px;margin:18px auto;max-width:560px;padding:16px 20px}.app{padding:7px 0;
border-bottom:1px solid #f0f0f6;font-size:14px}.msg{color:#6b6b7b;font-size:12px}
.bar{background:#e4e4ee;height:10px;border-radius:999px;overflow:hidden;margin:12px 0}
.bar i{display:block;height:100%;background:#4f46e5}.ok{color:#16a34a}.err{color:#b91c1c}
.wait{color:#9a9aab}.run{color:#4f46e5}</style></head><body>
<div class="head"><h1 id="title">MPUI Installer</h1><p id="sub">Installing…</p></div>
<div class="card"><div id="apps"></div><div class="bar"><i id="fill"></i></div>
<div class="msg" id="status"></div></div>
<script>
var icons={done:["✓","ok"],failed:["✗","err"],skipped:["–","wait"],installing:["●","run"],downloading:["●","run"],resolving:["○","wait"],waiting:["○","wait"]};
function tick(){fetch("state.json?_="+Date.now()).then(function(r){return r.json()}).then(function(s){
document.getElementById("title").textContent=s.title;
document.getElementById("fill").style.width=s.overallPercent+"%";
document.getElementById("status").textContent=s.message+" ("+s.overallPercent+"%)";
document.getElementById("apps").innerHTML=s.apps.map(function(a){var ic=icons[a.phase]||["○","wait"];
return '<div class="app"><span class="'+ic[1]+'">'+ic[0]+'</span> '+a.name+' <span class="msg">'+(a.message||"")+'</span></div>';}).join("");
if(s.phase==="done"){document.getElementById("sub").textContent=s.ok?"All apps installed successfully.":"Finished with errors - see the list below.";}
}).catch(function(){});setTimeout(tick,300);}
tick();
</script></body></html>`;

function log(line: string): void {
  const logFile = path.join(os.tmpdir(), "mpui-gui.log");
  void fs.appendFile(
    logFile,
    `[${new Date().toISOString()}] ${line}\n`,
    "utf8",
  ).catch(() => {});
}

/** The standalone installer UI page (embedded in the exe, fetched build, or fallback). */
async function resolveInstallerUiHtml(): Promise<string> {
  if (isSea()) {
    try {
      return getAsset("web/installer-ui.html", "utf8") as unknown as string;
    } catch {
      // fall through to file candidates
    }
  }
  const candidates = [
    process.env.MPUI_INSTALLER_UI,
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../../web-dist/installer-ui.html",
    ),
    path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../../build/mpui-web/dist/installer-ui.html",
    ),
  ].filter((p): p is string => Boolean(p));

  for (const file of candidates) {
    try {
      return await fs.readFile(file, "utf8");
    } catch {
      // try next
    }
  }
  log("gui: installer-ui.html not found - using built-in fallback page");
  return FALLBACK_HTML;
}

/** Open a chrome-less application window (Edge/Chrome --app), else the browser. */
function openAppWindow(url: string): void {
  const launch = (command: string, args: string[]): boolean => {
    try {
      spawn(command, args, {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
      log(`gui: opened via ${command}`);
      return true;
    } catch (error) {
      log(`gui: launch failed ${command}: ${(error as Error).message}`);
      return false;
    }
  };

  if (process.platform === "win32") {
    const browsers = [
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
      "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
      "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    ];
    for (const exe of browsers) {
      if (existsSync(exe) && launch(exe, [`--app=${url}`])) return;
    }
    launch("cmd", ["/c", "start", "", url]);
  } else if (process.platform === "darwin") {
    if (!launch("open", ["-a", "Google Chrome", "--args", `--app=${url}`])) {
      launch("open", [url]);
    }
  } else {
    launch("xdg-open", [url]);
  }
}

export async function launchInstallerGui(options: {
  stateFile: string;
  title: string;
}): Promise<GuiHandle | null> {
  try {
    const html = await resolveInstallerUiHtml();
    const root = path.join(os.tmpdir(), `mpui-gui-${process.pid}`);
    await fs.mkdir(root, { recursive: true });
    await fs.writeFile(path.join(root, "index.html"), html, "utf8");

    const server = await startStaticServer(root, 0);
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const url = `http://127.0.0.1:${port}/`;
    log(`gui: serving installer UI at ${url}`);
    openAppWindow(url);

    // Atomic, serialized state writes: the page polls every 300ms and must
    // never see a half-written document.
    const stateJson = path.join(root, "state.json");
    let queue: Promise<void> = Promise.resolve();
    const enqueueWrite = (state: GuiState): Promise<void> => {
      const job = async () => {
        const tmp = `${stateJson}.${Math.random().toString(36).slice(2)}.tmp`;
        await fs.writeFile(tmp, JSON.stringify(state), "utf8");
        await fs.rename(tmp, stateJson);
      };
      queue = queue.then(job, job);
      return queue;
    };

    return {
      refresh: enqueueWrite,
      // Keep serving the final summary; the user closes the window themselves.
      close: async () => {},
    };
  } catch (error) {
    log(`gui: failed to start: ${(error as Error).message}`);
    return null;
  }
}
