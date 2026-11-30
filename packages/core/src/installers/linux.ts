import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { Artifact } from "../manifest.js";
import { runCommand, type RunResult } from "./exec.js";

/**
 * Linux install strategies: deb, rpm, AppImage (per-user), flatpak and snap.
 */

async function installAppImage(
  artifact: Artifact,
  filePath: string,
  appId: string,
  appName: string,
): Promise<{ method: string; result: RunResult }> {
  const binDir = path.join(os.homedir(), ".local", "bin");
  const appsDir = path.join(
    os.homedir(),
    ".local",
    "share",
    "applications",
  );
  await fs.mkdir(binDir, { recursive: true });
  await fs.mkdir(appsDir, { recursive: true });

  const dest = path.join(binDir, appId);
  await fs.copyFile(filePath, dest);
  await fs.chmod(dest, 0o755);

  const desktopEntry = [
    "[Desktop Entry]",
    "Type=Application",
    `Name=${appName}`,
    `Exec=${dest}`,
    "Terminal=false",
    "Categories=Utility;",
    `Comment=Installed by MPUI (${artifact.version})`,
    "",
  ].join("\n");
  await fs.writeFile(
    path.join(appsDir, `mpui-${appId}.desktop`),
    desktopEntry,
  );

  return { method: "appimage", result: { code: 0, stdout: "", stderr: "" } };
}

export async function installLinux(
  artifact: Artifact,
  filePath: string | undefined,
  app: { id: string; name: string },
): Promise<{ method: string; result: RunResult }> {
  switch (artifact.format) {
    case "deb": {
      if (!filePath) throw new Error("deb install requires a downloaded file");
      try {
        return {
          method: "apt",
          result: await runCommand(
            "apt-get",
            ["install", "-y", filePath],
            { elevated: true, capture: true },
          ),
        };
      } catch {
        // Distro without apt: fall back to dpkg + dependency fix-up.
        await runCommand("dpkg", ["-i", filePath], {
          elevated: true,
          capture: true,
        }).catch(() => {});
        return {
          method: "dpkg",
          result: await runCommand(
            "apt-get",
            ["-f", "install", "-y"],
            { elevated: true, capture: true },
          ),
        };
      }
    }

    case "rpm": {
      if (!filePath) throw new Error("rpm install requires a downloaded file");
      try {
        return {
          method: "dnf",
          result: await runCommand("dnf", ["install", "-y", filePath], {
            elevated: true,
            capture: true,
          }),
        };
      } catch {
        return {
          method: "rpm",
          result: await runCommand("rpm", ["-Uvh", filePath], {
            elevated: true,
            capture: true,
          }),
        };
      }
    }

    case "appimage": {
      if (!filePath) {
        throw new Error("appimage install requires a downloaded file");
      }
      return installAppImage(artifact, filePath, app.id, app.name);
    }

    case "flatpak":
      return {
        method: "flatpak",
        result: await runCommand(
          "flatpak",
          ["install", "-y", "flathub", artifact.packageId ?? ""],
          { capture: true },
        ),
      };

    case "snap":
      return {
        method: "snap",
        result: await runCommand("snap", ["install", artifact.packageId ?? ""], {
          elevated: true,
          capture: true,
        }),
      };

    default:
      throw new Error(`Format "${artifact.format}" is not supported on Linux`);
  }
}
