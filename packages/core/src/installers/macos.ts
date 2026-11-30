import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { constants as fsConstants } from "node:fs";
import type { Artifact } from "../manifest.js";
import { runCommand, type RunResult } from "./exec.js";

/**
 * macOS install strategies: dmg (drag-free copy of .app bundles),
 * pkg (installer(8)) and brew (formula or cask).
 */

const APPLICATIONS_DIR = "/Applications";

async function findAppBundles(mountPoint: string): Promise<string[]> {
  const apps: string[] = [];
  const entries = await fs.readdir(mountPoint, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && entry.name.endsWith(".app")) {
      apps.push(path.join(mountPoint, entry.name));
    }
  }
  if (apps.length === 0) {
    // Some images nest the bundle inside a subfolder.
    for (const entry of entries) {
      if (entry.isDirectory()) {
        apps.push(...(await findAppBundles(path.join(mountPoint, entry.name))));
      }
    }
  }
  return apps;
}

async function canWrite(dir: string): Promise<boolean> {
  try {
    await fs.access(dir, fsConstants.W_OK);
    return true;
  } catch {
    return false;
  }
}

async function installDmg(
  artifact: Artifact,
  filePath: string,
): Promise<{ method: string; result: RunResult }> {
  const mountPoint = await fs.mkdtemp(
    path.join(os.tmpdir(), "mpui-dmg-"),
  );
  try {
    await runCommand(
      "hdiutil",
      ["attach", filePath, "-nobrowse", "-readonly", "-mountpoint", mountPoint],
      { capture: true },
    );
    const apps = await findAppBundles(mountPoint);
    if (apps.length === 0) {
      throw new Error(`No .app bundle found inside ${path.basename(filePath)}`);
    }

    const elevated = !(await canWrite(APPLICATIONS_DIR));
    for (const app of apps) {
      const dest = path.join(APPLICATIONS_DIR, path.basename(app));
      await fs.rm(dest, { recursive: true, force: true });
      await runCommand("cp", ["-R", app, dest], { elevated, capture: true });
    }
    return { method: "dmg-copy", result: { code: 0, stdout: "", stderr: "" } };
  } finally {
    await runCommand("hdiutil", ["detach", mountPoint], {
      capture: true,
    }).catch(() => {});
    await fs.rm(mountPoint, { recursive: true, force: true }).catch(() => {});
  }
}

export async function installMacos(
  artifact: Artifact,
  filePath: string | undefined,
): Promise<{ method: string; result: RunResult }> {
  switch (artifact.format) {
    case "dmg": {
      if (!filePath) throw new Error("dmg install requires a downloaded file");
      return installDmg(artifact, filePath);
    }

    case "pkg": {
      if (!filePath) throw new Error("pkg install requires a downloaded file");
      return {
        method: "installer",
        result: await runCommand(
          "installer",
          ["-pkg", filePath, "-target", "/"],
          { elevated: true, capture: true },
        ),
      };
    }

    case "brew": {
      const packageId = artifact.packageId ?? "";
      try {
        return {
          method: "brew-cask",
          result: await runCommand(
            "brew",
            ["install", "--cask", packageId],
            { capture: true },
          ),
        };
      } catch (caskError) {
        // Fall back to a formula when the package is not a cask.
        try {
          return {
            method: "brew-formula",
            result: await runCommand("brew", ["install", packageId], {
              capture: true,
            }),
          };
        } catch {
          throw caskError;
        }
      }
    }

    default:
      throw new Error(`Format "${artifact.format}" is not supported on macOS`);
  }
}
