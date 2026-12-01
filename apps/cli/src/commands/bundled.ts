import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import pc from "picocolors";
import { createInterface } from "node:readline/promises";
import {
  EmbeddedCatalog,
  GuiStateTracker,
  installApps,
  payloadCachesInstallers,
  readBundledPayload,
  writeBundledExecutable,
  makeBundledPayload,
  type Bundle,
  type BundledPayload,
  type MpuiEvent,
} from "@mpui/core";
import { createCache } from "../catalog-source.js";
import { createEventRenderer, log } from "../render.js";
import { guiStateFile, launchInstallerGui } from "../gui/front-end.js";

/**
 * "Bundled installer" mode: a generated MPUI executable that carries its app
 * selection (and the manifests) in a trailer. Double-clicking it — or running
 * it without arguments — installs that exact selection behind a GUI.
 *
 * GUI flow: ready state (selection + cache checkbox + Install button) →
 * the engine installs on the user's go.
 */

export interface BundledRunOptions {
  /** Force the text UI (scripts/CI). GUI is the default. */
  console?: boolean;
}

/**
 * Wait for the GUI's Install click: the window writes `<stateFile>.go` with
 * {"cache":bool}. Returns the caching choice, or "cancel" when the window is
 * closed before starting.
 */
async function waitForGo(
  goFile: string,
  guiPid: number | undefined,
  defaultCache: boolean,
): Promise<boolean | "cancel"> {
  for (;;) {
    try {
      const text = await fs.readFile(goFile, "utf8");
      await fs.rm(goFile, { force: true });
      return !text.includes('"cache":false');
    } catch {
      // not clicked yet
    }
    if (guiPid !== undefined) {
      try {
        process.kill(guiPid, 0);
      } catch {
        return "cancel"; // window closed
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    void defaultCache;
  }
}

function wantGui(options: BundledRunOptions): boolean {
  if (options.console) return false;
  if (process.env.MPUI_GUI === "0") return false;
  return true;
}

/**
 * On Windows a console-subsystem binary always opens a console when
 * double-clicked. For GUI installs we re-launch ourselves hidden and let the
 * original (console-owning) process exit immediately.
 */
function relaunchHidden(): never {
  const child = spawn(process.execPath, [], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, MPUI_GUI_CHILD: "1" },
  });
  child.unref();
  process.exit(0);
}

export async function runBundledInstaller(
  payload: BundledPayload,
  options: BundledRunOptions = {},
): Promise<void> {
  const gui = wantGui(options);

  if (
    gui &&
    process.platform === "win32" &&
    !process.env.MPUI_GUI_CHILD
  ) {
    relaunchHidden();
  }

  const catalog = new EmbeddedCatalog(payload);
  const index = await catalog.getIndex();
  const bundle: Bundle = {
    schemaVersion: 1,
    name: payload.name,
    apps: payload.apps,
  };

  if (!gui) {
    await runConsole(payload, bundle, catalog);
    return;
  }

  // ---- GUI mode -----------------------------------------------------------
  const stateFile = guiStateFile();
  const tracker = new GuiStateTracker(
    `${payload.name} — MPUI Installer`,
    index.apps.length > 0
      ? index.apps.map((app) => ({ id: app.id, name: app.name }))
      : payload.apps.map((app) => ({ id: app.id })),
  );
  const frontEnd = await launchInstallerGui({
    stateFile,
    title: tracker.title,
    cacheDefault: payloadCachesInstallers(payload),
  });

  if (!frontEnd) {
    // No GUI front-end available — degrade to the text UI.
    await runConsole(payload, bundle, catalog);
    return;
  }

  await frontEnd.refresh(tracker.state);
  const onEvent = (event: MpuiEvent) => {
    tracker.apply(event);
    void frontEnd.refresh(tracker.state);
  };

  // The window shows the selection with a cache checkbox and an Install
  // button; the engine waits for the user's go before touching the system.
  const goFile = `${stateFile}.go`;
  const decision = await waitForGo(
    goFile,
    frontEnd.pid,
    payloadCachesInstallers(payload),
  );
  if (decision === "cancel") {
    log(pc.dim("Installer closed before starting."));
    process.exitCode = 0;
    return;
  }
  const cacheInstallers = decision;
  tracker.begin("Starting…");
  await frontEnd.refresh(tracker.state);

  const result = await installApps(bundle, {
    catalog,
    cache: createCache(),
    useCache: cacheInstallers,
    storeInCache: cacheInstallers,
    downloadDir: cacheInstallers ? undefined : os.tmpdir(),
    onEvent,
  });

  tracker.finish(result.items);
  await frontEnd.refresh(tracker.state);
  await frontEnd.close();
  process.exitCode = result.items.some((item) => item.status === "failed")
    ? 1
    : 0;
}

async function runConsole(
  payload: BundledPayload,
  bundle: Bundle,
  catalog: EmbeddedCatalog,
): Promise<void> {
  log(pc.bold(`MPUI bundled installer — ${payload.name}`));
  log(pc.dim(`  ${payload.apps.length} app(s): ${payload.apps.map((a) => a.id).join(", ")}`));
  const cacheInstallers = payloadCachesInstallers(payload);
  log(
    pc.dim(
      cacheInstallers
        ? "  installers are cached locally for fast offline re-installs"
        : "  installer caching is disabled for this run",
    ),
  );
  log("");

  const result = await installApps(bundle, {
    catalog,
    cache: createCache(),
    useCache: cacheInstallers,
    storeInCache: cacheInstallers,
    downloadDir: cacheInstallers ? undefined : os.tmpdir(),
    onEvent: createEventRenderer(),
  });

  log("");
  let failed = 0;
  for (const item of result.items) {
    if (item.status === "installed") {
      log(pc.green(`✓ ${item.name} (${item.method}${item.fromCache ? ", cached" : ""})`));
    } else if (item.status === "skipped") {
      log(pc.yellow(`- ${item.name}: ${item.message ?? "skipped"}`));
    } else {
      failed += 1;
      log(pc.red(`✗ ${item.name}: ${item.message ?? "failed"}`));
    }
  }
  log("");
  log(
    failed === 0
      ? pc.green(`✓ ${payload.name}: all done`)
      : pc.red(`✗ ${payload.name}: ${failed} app(s) failed`),
  );
  process.exitCode = failed === 0 ? 0 : 1;

  if (process.stdout.isTTY && process.env.MPUI_NO_PAUSE !== "1") {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    await rl.question(pc.dim("Press Enter to close… "));
    rl.close();
  }
}

/** Entry helper used by the CLI: returns true when bundled mode ran. */
export async function tryBundledInstallerMode(): Promise<boolean> {
  const args = process.argv.slice(2).filter((a) => a !== "--console");
  if (args.length > 0) return false;
  const payload = await readBundledPayload(process.execPath);
  if (!payload) return false;
  await runBundledInstaller(payload, {
    console: process.argv.includes("--console"),
  });
  return true;
}

/** `mpui bundle embed` — generate a custom installer executable. */
export async function embedBundleIntoExecutable(options: {
  template: string;
  output: string;
  name: string;
  apps: { id: string; version?: string }[];
  manifests: Record<string, string>;
  cache?: boolean;
}): Promise<void> {
  const payload = makeBundledPayload({
    name: options.name,
    apps: options.apps,
    manifests: options.manifests,
    cache: options.cache,
  });
  await writeBundledExecutable(
    path.resolve(options.template),
    path.resolve(options.output),
    payload,
  );
  const stat = await fs.stat(path.resolve(options.output));
  log(
    pc.green(
      `✓ wrote ${options.output} (${(stat.size / 1024 / 1024).toFixed(1)} MB, ${options.apps.length} apps embedded)`,
    ),
  );
}

/** `mpui bundle inspect` — show what a generated installer contains. */
export async function inspectExecutable(file: string): Promise<void> {
  const payload = await readBundledPayload(path.resolve(file));
  if (!payload) {
    log(pc.dim("No bundled selection found in this file (plain MPUI executable)."));
    return;
  }
  log(pc.bold(`${payload.name}`) + pc.dim(` — ${payload.apps.length} app(s)`));
  if (payload.createdAt) log(pc.dim(`  created ${payload.createdAt}`));
  if (payload.cache === false) {
    log(pc.dim("  installer caching: disabled on the target PC"));
  }
  for (const app of payload.apps) {
    log(`  - ${app.id}${app.version ? pc.dim(` (${app.version})`) : ""}`);
  }
}
