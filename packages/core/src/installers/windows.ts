import type { Artifact } from "../manifest.js";
import {
  isElevationRequired,
  runCommand,
  runElevatedWindows,
  type RunResult,
} from "./exec.js";

/**
 * Windows install strategies.
 * Every method is silent by design (MPUI must never block on a GUI prompt).
 */

/**
 * Run a Windows file installer. Per-machine installers (VLC, 7-Zip, ...)
 * carry a requireAdministrator manifest: spawning them from a non-elevated
 * process fails with EACCES (ERROR_ELEVATION_REQUIRED), so retry elevated —
 * one UAC prompt, then the installer runs silently.
 */
async function runFileInstaller(
  file: string,
  args: string[],
  onElevation?: () => void,
): Promise<RunResult> {
  try {
    return await runCommand(file, args);
  } catch (error) {
    if (isElevationRequired(error)) {
      onElevation?.();
      return runElevatedWindows(file, args);
    }
    throw error;
  }
}

export async function installWindows(
  artifact: Artifact,
  filePath: string | undefined,
  onElevation?: () => void,
): Promise<{ method: string; result: RunResult }> {
  switch (artifact.format) {
    case "msi": {
      if (!filePath) {
        throw new Error("Windows msi installers require a downloaded file");
      }
      return {
        method: "msiexec",
        result: await runFileInstaller(
          "msiexec",
          ["/i", filePath, "/qn", "/norestart"],
          onElevation,
        ),
      };
    }

    case "exe": {
      if (!filePath) {
        throw new Error("Windows exe installers require a downloaded file");
      }
      const silentArgs = artifact.silentArgs;
      if (!silentArgs) {
        throw new Error(
          "Manifest has no silentArgs for this exe installer; refusing to run an interactive installer",
        );
      }
      return {
        method: "exe-silent",
        result: await runFileInstaller(
          filePath,
          silentArgs.split(/\s+/),
          onElevation,
        ),
      };
    }

    case "msix":
    case "appx": {
      if (!filePath) {
        throw new Error(
          "Windows msix/appx installers require a downloaded file",
        );
      }
      return {
        method: "add-appxpackage",
        result: await runCommand(
          "powershell",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `Add-AppxPackage -Path '${filePath.replace(/'/g, "''")}'`,
          ],
          { capture: true },
        ),
      };
    }

    case "winget":
      return {
        method: "winget",
        result: await runCommand(
          "winget",
          [
            "install",
            "--id",
            artifact.packageId ?? "",
            "--exact",
            "--silent",
            "--accept-package-agreements",
            "--accept-source-agreements",
          ],
          { capture: true },
        ),
      };

    default:
      throw new Error(
        `Format "${artifact.format}" is not supported on Windows`,
      );
  }
}
