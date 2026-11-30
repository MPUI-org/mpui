import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { ArchId, PlatformId } from "./manifest.js";

const execFileAsync = promisify(execFile);

export interface Target {
  platform: PlatformId;
  arch: ArchId;
}

export function detectPlatform(): PlatformId {
  switch (process.platform) {
    case "win32":
      return "windows";
    case "darwin":
      return "macos";
    case "linux":
      return "linux";
    default:
      throw new Error(`Unsupported platform: ${process.platform}`);
  }
}

export function detectArch(): ArchId {
  switch (process.arch) {
    case "x64":
      return "x64";
    case "arm64":
      return "arm64";
    default:
      throw new Error(`Unsupported CPU architecture: ${process.arch}`);
  }
}

export function detectTarget(): Target {
  return { platform: detectPlatform(), arch: detectArch() };
}

/** Check whether a helper command (winget, brew, dpkg, ...) is available. */
export async function commandExists(command: string): Promise<boolean> {
  const checker = process.platform === "win32" ? "where" : "which";
  try {
    await execFileAsync(checker, [command]);
    return true;
  } catch {
    return false;
  }
}

export interface DoctorReport {
  node: string;
  platform: PlatformId;
  arch: ArchId;
  commands: Record<string, boolean>;
}

/** Environment report used by `mpui doctor`. */
export async function doctorReport(): Promise<DoctorReport> {
  const commands =
    detectPlatform() === "windows"
      ? ["winget", "msiexec", "powershell", "curl"]
      : detectPlatform() === "macos"
        ? ["brew", "hdiutil", "installer", "sudo"]
        : ["dpkg", "rpm", "apt-get", "dnf", "flatpak", "snap", "sudo"];

  const results: Record<string, boolean> = {};
  for (const command of commands) {
    results[command] = await commandExists(command);
  }
  return {
    node: process.version,
    platform: detectPlatform(),
    arch: detectArch(),
    commands: results,
  };
}
