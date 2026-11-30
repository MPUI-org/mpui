import type { ArchId, PlatformId } from "@mpui/core/browser";

/** Best-effort OS/arch detection from the browser. */

export interface WebTarget {
  platform: PlatformId;
  arch: ArchId;
}

export function detectWebTarget(): WebTarget {
  const ua = navigator.userAgent;
  const platform: PlatformId = /Windows/i.test(ua)
    ? "windows"
    : /Macintosh|Mac OS X/i.test(ua)
      ? "macos"
      : "linux";
  const arch: ArchId = /arm|aarch64/i.test(ua) ? "arm64" : "x64";
  return { platform, arch };
}

export const platformLabels: Record<PlatformId, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};

export const archLabels: Record<ArchId, string> = {
  x64: "x64",
  arm64: "ARM64",
  universal: "Universal",
};
