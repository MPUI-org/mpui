import type { PlannedItem } from "../plan.js";
import type { RunResult } from "./exec.js";
import { installWindows } from "./windows.js";
import { installMacos } from "./macos.js";
import { installLinux } from "./linux.js";

export interface InstallArtifactResult {
  method: string;
  result: RunResult;
}

/**
 * Run the actual installation for a planned item.
 * `filePath` is the cached/downloaded installer file (omitted for
 * package-manager based artifacts like winget/brew/flatpak/snap).
 */
export async function installArtifact(
  item: PlannedItem,
  filePath?: string,
): Promise<InstallArtifactResult> {
  const { artifact, platform } = item;

  switch (platform) {
    case "windows":
      if (!filePath) {
        throw new Error("Windows file installers require a downloaded file");
      }
      return installWindows(artifact, filePath);

    case "macos":
      return installMacos(artifact, filePath);

    case "linux":
      return installLinux(artifact, filePath, {
        id: item.manifest.id,
        name: item.manifest.name,
      });

    default:
      throw new Error(`Unsupported platform: ${platform satisfies never}`);
  }
}
