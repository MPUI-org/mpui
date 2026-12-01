#!/usr/bin/env node
import fs from "node:fs";
import { isSea } from "node:sea";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import pc from "picocolors";
import { setElevator, runCommand } from "@mpui/core";
import { registerCatalogCommands } from "./commands/catalog.js";
import { registerInstallCommands } from "./commands/install.js";
import { registerCacheCommands, registerDoctorCommand } from "./commands/cache.js";
import { registerBundleCommands } from "./commands/bundle.js";
import { registerUiCommand } from "./commands/ui.js";
import { registerLocalCommands } from "./commands/local.js";
import { registerPortableCommand } from "./commands/portable.js";
import { registerSelfUpdateCommand } from "./commands/self-update.js";
import { registerAppCommand, runAppWindow } from "./commands/app.js";
import { tryBundledInstallerMode } from "./commands/bundled.js";
import { VERSION } from "./version.js";

// Clean up the backup left behind by a successful self-update.
if (isSea()) {
  try {
    fs.rmSync(`${process.execPath}.old`, { force: true });
  } catch {
    // best effort
  }
}

// Hidden internal command: run an installer from an elevated MPUI process
// (launched via UAC by runElevatedWindows — the consent dialog names our app).
if (process.argv[2] === "__elevated-run") {
  try {
    const payload = JSON.parse(
      Buffer.from(process.argv[3] ?? "", "base64").toString("utf8"),
    ) as { file?: string; args?: string[] };
    if (!payload.file) throw new Error("missing target file");
    runCommand(payload.file, payload.args ?? [], { capture: true })
      .then(() => process.exit(0))
      .catch((error: unknown) => {
        const result = (error as { result?: { code?: number } }).result;
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(result?.code ?? 1);
      });
  } catch (error) {
    console.error(
      `__elevated-run: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(2);
  }
} else {
  // The UAC elevation request must come from MPUI itself.
  setElevator(
    isSea()
      ? [process.execPath]
      : [process.execPath, fileURLToPath(import.meta.url)],
  );
}

const program = new Command();

program
  .name("mpui")
  .description(
    "MPUI — Multi Platform Universal Installer. Install apps on Windows, macOS and Linux from a shared catalog, with cached installers for fast offline re-installs.",
  )
  .version(VERSION)
  .option("--offline", "use the local catalog snapshot only (no network)")
  .hook("preAction", (thisCommand) => {
    if (thisCommand.opts().offline) process.env.MPUI_OFFLINE = "1";
  });

registerCatalogCommands(program);
registerInstallCommands(program);
registerCacheCommands(program);
registerBundleCommands(program);
registerLocalCommands(program);
registerUiCommand(program);
registerAppCommand(program);
registerPortableCommand(program);
registerSelfUpdateCommand(program);
registerDoctorCommand(program);

async function main(): Promise<void> {
  // The elevated runner is handled at startup; never hand it to commander.
  if (process.argv[2] === "__elevated-run") return;
  // Generated installers ("Ninite mode"): no arguments + an embedded bundle
  // selection -> install that selection behind the GUI.
  if (await tryBundledInstallerMode()) return;
  // The standalone executable double-clicked (no arguments, no bundle) opens
  // the native app window.
  if (process.argv.length === 2 && isSea()) {
    await runAppWindow();
    return;
  }
  await program.parseAsync(process.argv);
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(pc.red(`✗ ${message}`));
  process.exitCode = 1;
});
