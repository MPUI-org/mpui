import type { Bundle, PlatformId } from "@mpui/core/browser";

/** Bundle (.mpuibundle) construction and bootstrap helpers. */

export function buildBundle(name: string, ids: string[]): Bundle {
  return {
    schemaVersion: 1,
    name,
    createdAt: new Date().toISOString(),
    apps: ids.map((id) => ({ id })),
  };
}

export function bundleFileName(bundle: Bundle): string {
  const slug =
    bundle.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "bundle";
  return `${slug}.mpuibundle`;
}

export function downloadBundle(bundle: Bundle): void {
  const blob = new Blob([JSON.stringify(bundle, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = bundleFileName(bundle);
  anchor.click();
  URL.revokeObjectURL(url);
}

export function cliCommand(ids: string[]): string {
  return `npx -y @mpui/cli@latest install ${ids.join(" ")}`;
}

export function bundleInstallCommand(fileName: string): string {
  return `mpui bundle install ${fileName}`;
}

export function bootstrapScript(ids: string[], platform: PlatformId): string {
  const install = cliCommand(ids);
  if (platform === "windows") {
    return [
      "# MPUI bootstrap (PowerShell) — requires Node.js: https://nodejs.org",
      "# Each installer is downloaded once and cached in %USERPROFILE%\\.mpui\\cache",
      "# for fast offline re-installs. All installs run silently.",
      install,
      "",
    ].join("\r\n");
  }
  return [
    "#!/usr/bin/env bash",
    "# MPUI bootstrap — requires Node.js: https://nodejs.org",
    "# Each installer is downloaded once and cached in ~/.mpui/cache",
    "# for fast offline re-installs. All installs run silently.",
    "set -euo pipefail",
    install,
    "",
  ].join("\n");
}

export function bootstrapFileName(platform: PlatformId): string {
  return platform === "windows" ? "install-mpui.ps1" : "install-mpui.sh";
}

export function downloadTextFile(fileName: string, text: string): void {
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}
