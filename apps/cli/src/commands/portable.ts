import fs from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";
import { isSea } from "node:sea";
import pc from "picocolors";
import type { Command } from "commander";
import { isPortable, mpuiHome } from "@mpui/core";
import { log } from "../render.js";

/**
 * Portable mode: MPUI lives in a folder (e.g. on a USB drive) together with
 * its config, installer cache and catalog snapshot.
 */

const MARKER = "mpui-portable.txt";
const MARKER_CONTENT = [
  "MPUI portable mode marker.",
  "Keep this file next to the mpui executable: MPUI will store its",
  "configuration, installer cache and catalog snapshot in ./data",
  "inside this folder (e.g. on a USB drive) instead of the user profile.",
  "",
].join("\n");

export function registerPortableCommand(program: Command): void {
  const portable = program
    .command("portable")
    .description("Install and manage portable mode (USB drive / folder)");

  portable
    .command("init")
    .description("Set up portable mode in a folder (copies the executable when possible)")
    .argument("[dir]", "target folder (default: the folder of the running executable)")
    .action(async (dir?: string) => {
      const target = path.resolve(dir ?? path.dirname(process.execPath));
      await fs.mkdir(target, { recursive: true });
      await fs.mkdir(path.join(target, "data"), { recursive: true });
      await fs.writeFile(path.join(target, MARKER), MARKER_CONTENT, "utf8");

      // When running as a standalone executable, copy it into the folder too.
      const exeName = process.platform === "win32" ? "mpui.exe" : "mpui";
      const sourceExe = process.execPath;
      const destExe = path.join(target, exeName);
      let copied = false;
      if (isSea() && path.dirname(sourceExe) !== target && existsSync(sourceExe)) {
        try {
          await fs.copyFile(sourceExe, destExe);
          if (process.platform !== "win32") {
            await fs.chmod(destExe, 0o755);
          }
          copied = true;
        } catch (error) {
          log(pc.yellow(`! could not copy the executable: ${(error as Error).message}`));
        }
      }

      log(pc.green(`✓ portable mode ready in ${target}`));
      log(`  marker:   ${path.join(target, MARKER)}`);
      log(`  data dir: ${path.join(target, "data")}`);
      if (copied) log(`  exe:      ${destExe}`);
      log("");
      log(pc.dim("Everything MPUI stores (config, installer cache, catalog"));
      log(pc.dim("snapshot) now lives in the data dir — ideal for USB drives."));
      log(pc.dim("Tip: run \"mpui download <apps…>\" online to fill the cache,"));
      log(pc.dim("then \"mpui install <apps…>\" anywhere — even fully offline."));
    });

  portable
    .command("status")
    .description("Show whether portable mode is active")
    .action(() => {
      if (isPortable()) {
        log(pc.green(`✓ portable mode active — data in ${mpuiHome()}`));
      } else {
        log(pc.dim("Portable mode is not active (using ~/.mpui)."));
        log(pc.dim("Standalone executables keep their data next to the exe by default."));
        log(pc.dim('Run "mpui portable init [dir]" to pin a folder (also for source runs).'));
      }
    });
}
