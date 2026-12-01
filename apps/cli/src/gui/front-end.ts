import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { GuiState } from "@mpui/core";
import { compileNativeGui, launchNativeGui } from "./native.js";

/**
 * Installer GUI front-end: a native Win32/.NET window (compiled on the go by
 * gui/native.ts — no browser engine, no PowerShell) that renders the
 * GuiState document the engine writes to the state file.
 *
 * Platforms without the native GUI fall back to the console UI.
 */

export interface GuiHandle {
  refresh(state: GuiState): Promise<void>;
  close(): Promise<void>;
  pid?: number;
}

export function guiStateFile(): string {
  return path.join(os.tmpdir(), `mpui-gui-${process.pid}-${Date.now()}.json`);
}

function log(line: string): void {
  const logFile = path.join(os.tmpdir(), "mpui-gui.log");
  void fs.appendFile(
    logFile,
    `[${new Date().toISOString()}] ${line}\n`,
    "utf8",
  ).catch(() => {});
}

export async function launchInstallerGui(options: {
  stateFile: string;
  title: string;
  /** Default state of the window's "Cache installers" checkbox. */
  cacheDefault: boolean;
}): Promise<GuiHandle | null> {
  if (process.platform !== "win32") {
    log("gui: native GUI is Windows-only for now - using console UI");
    return null;
  }

  try {
    const exe = await compileNativeGui("installer");
    if (!exe) {
      log("gui: csc.exe (.NET Framework compiler) not found - using console UI");
      return null;
    }

    // Atomic, serialized state writes: the window polls the file every 300ms
    // and must never see a half-written document.
    let queue: Promise<void> = Promise.resolve();
    const enqueueWrite = (state: GuiState): Promise<void> => {
      const job = async () => {
        const tmp = `${options.stateFile}.${Math.random().toString(36).slice(2)}.tmp`;
        await fs.writeFile(tmp, JSON.stringify(state), "utf8");
        await fs.rename(tmp, options.stateFile);
      };
      queue = queue.then(job, job);
      return queue;
    };

    await enqueueWrite({
      title: options.title,
      phase: "waiting",
      apps: [],
      overallPercent: 0,
      message: "Ready to install.",
      ok: true,
    });

    const pid = launchNativeGui(exe, [
      options.stateFile,
      `${options.stateFile}.go`,
      options.cacheDefault ? "1" : "0",
    ]);
    if (!pid) {
      log("gui: failed to launch the native installer window");
      return null;
    }
    log(`gui: native installer window pid=${pid} (${exe})`);

    return {
      refresh: enqueueWrite,
      // The window keeps the final summary; the user closes it themselves.
      close: async () => {},
      pid,
    };
  } catch (error) {
    log(`gui: failed to start: ${(error as Error).message}`);
    return null;
  }
}
