import {
  selectArtifact,
  type AppManifest,
  type Artifact,
  type ArchId,
  type Bundle,
  type BundleApp,
  type CatalogIndex,
  type PlatformId,
} from "./manifest.js";
import type { CatalogSource } from "./catalog-client.js";
import { detectTarget, type Target } from "./detect.js";

/** Resolve a bundle (app selection) into a concrete install plan. */

export interface PlannedItem {
  requested: BundleApp;
  manifest: AppManifest;
  artifact: Artifact;
  platform: PlatformId;
  arch: ArchId;
  /** False for package-manager artifacts (winget/brew/flatpak/snap). */
  needsDownload: boolean;
}

export interface SkippedApp {
  id: string;
  reason: string;
}

export interface InstallPlan {
  target: Target;
  items: PlannedItem[];
  skipped: SkippedApp[];
}

const managerFormats = new Set(["winget", "brew", "flatpak", "snap"]);

export async function resolveBundle(
  bundle: Bundle,
  catalog: CatalogSource,
  target: Target = detectTarget(),
): Promise<InstallPlan> {
  const items: PlannedItem[] = [];
  const skipped: SkippedApp[] = [];

  for (const requested of bundle.apps) {
    let manifest: AppManifest;
    try {
      manifest = await catalog.getManifest(requested.id);
    } catch (error) {
      skipped.push({ id: requested.id, reason: (error as Error).message });
      continue;
    }

    const artifact = selectArtifact(manifest, target.platform, target.arch);
    if (!artifact) {
      skipped.push({
        id: requested.id,
        reason: `No build for ${target.platform}/${target.arch}`,
      });
      continue;
    }

    if (requested.version && artifact.version !== requested.version) {
      skipped.push({
        id: requested.id,
        reason: `Catalog serves version ${artifact.version}, requested ${requested.version}`,
      });
      continue;
    }

    items.push({
      requested,
      manifest,
      artifact,
      platform: target.platform,
      arch: target.arch,
      needsDownload: !managerFormats.has(artifact.format),
    });
  }

  return { target, items, skipped };
}

/** Convenience preview used by `mpui install --dry-run`. */
export function describePlan(plan: InstallPlan): string[] {
  const lines = plan.items.map((item) => {
    const method = item.needsDownload
      ? `${item.artifact.format} from ${item.artifact.url ?? "?"}`
      : `${item.artifact.format} (${item.artifact.packageId})`;
    return `+ ${item.manifest.name} ${item.artifact.version} — ${method}`;
  });
  for (const skip of plan.skipped) {
    lines.push(`- ${skip.id} — skipped: ${skip.reason}`);
  }
  return lines;
}

/** Human-readable catalog statistics (used by the CLI). */
export function catalogStats(index: CatalogIndex): {
  apps: number;
  platforms: Record<PlatformId, number>;
} {
  const platforms: Record<PlatformId, number> = {
    windows: 0,
    macos: 0,
    linux: 0,
  };
  for (const app of index.apps) {
    for (const p of app.platforms) platforms[p] += 1;
  }
  return { apps: index.apps.length, platforms };
}
