import fs from "node:fs/promises";
import path from "node:path";
import pc from "picocolors";
import type { Command } from "commander";
import { mpuiHome } from "@mpui/core";
import { log } from "../render.js";
import { startStaticServer } from "../static-server.js";
import { createEngineApi } from "../engine-api.js";
import {
  compileNativeGui,
  launchNativeGui,
  waitForGui,
} from "../gui/native.js";

/**
 * `mpui app` — the base app as a native window (Win32/.NET, no browser
 * engine): a catalog checklist with "Install on this PC" / "Cache for offline
 * use" actions, powered by the engine API on localhost.
 */
export async function runAppWindow(): Promise<void> {
  if (process.platform !== "win32") {
    log(
      pc.yellow(
        "The native app window is currently Windows-only — use \"mpui ui\" for the web interface or the mpui commands.",
      ),
    );
    return;
  }

  const exe = await compileNativeGui("app");
  if (!exe) {
    throw new Error(
      "Could not build the native window (csc.exe from the .NET Framework not found). Use \"mpui ui\" or the mpui commands instead.",
    );
  }

  // The window talks to the engine through the local API.
  const root = path.join(mpuiHome(), "gui-www");
  await fs.mkdir(root, { recursive: true });
  const engine = createEngineApi();
  const server = await startStaticServer(root, 0, {
    api: (req, res, url) => engine.handle(req, res, url),
  });
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  const pid = launchNativeGui(exe, [baseUrl]);
  if (!pid) {
    server.close();
    throw new Error("Failed to launch the native app window.");
  }

  log(pc.green("✓ MPUI app window is running"));
  log(pc.dim("  close the window to exit"));
  await waitForGui(pid);
  server.close();
}

export function registerAppCommand(program: Command): void {
  program
    .command("app")
    .description("Open the MPUI app window (native UI: select, install, cache)")
    .action(async () => {
      await runAppWindow();
    });
}
