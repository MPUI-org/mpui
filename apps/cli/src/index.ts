#!/usr/bin/env node
import { Command } from "commander";
import pc from "picocolors";
import { registerCatalogCommands } from "./commands/catalog.js";
import { registerInstallCommands } from "./commands/install.js";
import { registerCacheCommands, registerDoctorCommand } from "./commands/cache.js";
import { registerBundleCommands } from "./commands/bundle.js";
import { registerUiCommand } from "./commands/ui.js";

const program = new Command();

program
  .name("mpui")
  .description(
    "MPUI — Multi Platform Universal Installer. Install apps on Windows, macOS and Linux from a shared catalog, with cached installers for fast offline re-installs.",
  )
  .version("0.1.0");

registerCatalogCommands(program);
registerInstallCommands(program);
registerCacheCommands(program);
registerBundleCommands(program);
registerUiCommand(program);
registerDoctorCommand(program);

program.parseAsync(process.argv).catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(pc.red(`✗ ${message}`));
  process.exitCode = 1;
});
