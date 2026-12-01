#!/usr/bin/env node
import fs from "node:fs";
import { isSea } from "node:sea";
import { Command } from "commander";
import pc from "picocolors";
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
