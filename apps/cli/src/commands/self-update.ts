import fs from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { isSea } from "node:sea";
import pc from "picocolors";
import type { Command } from "commander";
import {
  detectTarget,
  downloadFile,
  hashFile,
  type ArchId,
  type PlatformId,
} from "@mpui/core";
import { log } from "../render.js";
import { VERSION } from "../version.js";

/**
 * Self-update for standalone (SEA) executables: checks the GitHub releases of
 * MPUI-org/mpui, asks for confirmation, verifies checksums and swaps the
 * running executable atomically (rename-based, works on all platforms).
 */

const RELEASES_URL =
  process.env.MPUI_RELEASES_URL ??
  "https://api.github.com/repos/MPUI-org/mpui/releases";

interface ReleaseAsset {
  name: string;
  browser_download_url: string;
}

interface Release {
  tag_name: string;
  assets: ReleaseAsset[];
}

export function expectedAssetName(
  platform: PlatformId,
  arch: ArchId,
): string {
  return `mpui-${platform}-${arch}${platform === "windows" ? ".exe" : ""}`;
}

function parseVersion(version: string): number[] {
  return version.replace(/^v/i, "").split(".").map((n) => Number(n) || 0);
}

function isNewer(candidate: string, current: string): boolean {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  for (let i = 0; i < 3; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

async function fetchLatestRelease(): Promise<Release> {
  const response = await fetch(`${RELEASES_URL}/releases/latest`, {
    headers: {
      accept: "application/vnd.github+json",
      "user-agent": `mpui/${VERSION}`,
    },
  });
  if (response.status === 404) {
    throw new Error("No releases have been published yet.");
  }
  if (!response.ok) {
    throw new Error(`Release check failed (${response.status}).`);
  }
  return (await response.json()) as Release;
}

export function registerSelfUpdateCommand(program: Command): void {
  program
    .command("self-update")
    .description("Update the MPUI executable to the latest release (asks first)")
    .option("--check", "only report whether an update is available")
    .option("-y, --yes", "update without asking for confirmation")
    .action(async (options: { check?: boolean; yes?: boolean }) => {
      if (!isSea()) {
        log(pc.dim("Running from source — use \"git pull && npm run build\" instead."));
        return;
      }

      const target = detectTarget();
      const name = expectedAssetName(target.platform, target.arch);
      const release = await fetchLatestRelease();
      const latest = release.tag_name.replace(/^v/i, "");

      if (!isNewer(latest, VERSION)) {
        log(pc.green(`✓ MPUI ${VERSION} is up to date (latest release: ${latest}).`));
        return;
      }

      const asset = release.assets.find((a) => a.name === name);
      if (!asset) {
        throw new Error(
          `Update ${latest} is available but has no asset named "${name}". Assets: ${release.assets.map((a) => a.name).join(", ") || "(none)"}`,
        );
      }

      log(pc.bold(`Update available: ${VERSION} → ${latest}`));
      if (options.check) {
        log(pc.dim("Run \"mpui self-update\" to install it."));
        return;
      }

      if (!options.yes) {
        if (!process.stdout.isTTY) {
          throw new Error("Not a terminal — re-run with --yes to update unattended.");
        }
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        const answer = (await rl.question(`Update now? [y/N] `)).trim().toLowerCase();
        rl.close();
        if (answer !== "y" && answer !== "yes") {
          log(pc.dim("Update cancelled."));
          return;
        }
      }

      // Download to a side file first.
      const exePath = process.execPath;
      const staging = `${exePath}.download`;
      log(`Downloading ${name}…`);
      await downloadFile(asset.browser_download_url, staging, {
        onProgress: ({ receivedBytes, totalBytes }) => {
          if (totalBytes) {
            process.stdout.write(
              `\r  ${(receivedBytes / 1024 / 1024).toFixed(1)} / ${(totalBytes / 1024 / 1024).toFixed(1)} MB`,
            );
          }
        },
      });
      process.stdout.write("\r");

      // Verify against the published checksums when available.
      const checksumsAsset = release.assets.find((a) => a.name === "checksums.txt");
      if (checksumsAsset) {
        const text = await (await fetch(checksumsAsset.browser_download_url)).text();
        const expected = text
          .split("\n")
          .map((line) => line.trim().split(/\s+/))
          .find((parts) => parts[1] === name)?.[0];
        if (expected) {
          const actual = await hashFile(staging);
          if (actual.toLowerCase() !== expected.toLowerCase()) {
            await fs.rm(staging, { force: true });
            throw new Error(
              `Checksum mismatch: expected ${expected}, got ${actual}. Update aborted.`,
            );
          }
          log(pc.green("✓ checksum verified"));
        } else {
          log(pc.yellow("! no checksum entry for this asset — skipping verification"));
        }
      } else {
        log(pc.yellow("! release publishes no checksums.txt — skipping verification"));
      }

      // Swap: rename the running executable aside, then move the new one in.
      // The bundled-selection trailer (if any) is preserved across updates.
      const { readBundledPayload, encodeBundledPayload } = await import(
        "@mpui/core"
      );
      const embedded = await readBundledPayload(exePath);

      const backup = `${exePath}.old`;
      await fs.rm(backup, { force: true });
      await fs.rename(exePath, backup);
      await fs.rename(staging, exePath);
      if (embedded) {
        await fs.appendFile(exePath, encodeBundledPayload(embedded));
      }
      if (process.platform !== "win32") {
        await fs.chmod(exePath, 0o755);
      }

      log(pc.green(`✓ MPUI updated to ${latest}. Restart mpui to use it.`));
      log(pc.dim(`(the previous version is kept at ${backup} — safe to delete)`));
    });
}
