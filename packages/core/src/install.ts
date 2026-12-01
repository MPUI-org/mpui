import path from "node:path";
import fs from "node:fs/promises";
import { InstallerCache, cacheKey, type CacheEntry } from "./cache.js";
import { getConfig } from "./config.js";
import { downloadFile } from "./download.js";
import { detectTarget, type Target } from "./detect.js";
import { noopEventHandler, type MpuiEventHandler } from "./events.js";
import type { Bundle } from "./manifest.js";
import type { CatalogSource } from "./catalog-client.js";
import { resolveBundle, type InstallPlan, type PlannedItem } from "./plan.js";
import { installArtifact } from "./installers/index.js";

/**
 * Install orchestration: resolve bundle -> cache/download installer ->
 * verify checksum -> silent install -> record in cache.
 */

export interface InstallAppsOptions {
  catalog: CatalogSource;
  target?: Target;
  cache?: InstallerCache;
  /** Reuse cached installers (default true). */
  useCache?: boolean;
  /** Store downloaded installers in the cache (default true). */
  storeInCache?: boolean;
  onEvent?: MpuiEventHandler;
  /** Where downloads land when storeInCache is false. */
  downloadDir?: string;
  /** Custom fetch implementation (tests, proxies). */
  fetchFn?: typeof fetch;
}

export interface InstallItemResult {
  id: string;
  name: string;
  status: "installed" | "skipped" | "failed";
  method?: string;
  fromCache?: boolean;
  message?: string;
}

export interface InstallAppsResult {
  plan: InstallPlan;
  items: InstallItemResult[];
}

export interface EnsuredArtifact {
  path: string;
  fromCache: boolean;
  /**
   * hit      – cache entry reused (incl. offline fallback)
   * current  – explicit refresh ran; the cached installer is unchanged
   * updated  – explicit refresh replaced the cached installer
   * cached   – downloaded and stored in the cache
   * downloaded – downloaded without storing (storeInCache: false)
   */
  status: "hit" | "current" | "updated" | "cached" | "downloaded";
  /** Extra context for UIs (e.g. "installed from cache (offline)"). */
  note?: string;
}

function defaultDownloadDir(cache: InstallerCache): string {
  return path.join(cache.rootDir, "downloads");
}

/** Get the installer file for an item: cache hit, refresh, or download. */
export async function ensureArtifact(
  item: PlannedItem,
  options: InstallAppsOptions & { cache: InstallerCache; refresh?: boolean },
): Promise<EnsuredArtifact> {
  const { cache, onEvent = noopEventHandler } = options;
  const { artifact, manifest, platform, arch } = item;
  const key = cacheKey(manifest.id, artifact.version, platform, arch);

  let entry: CacheEntry | undefined;
  if (options.useCache !== false) {
    const candidates = await cache.find({
      id: manifest.id,
      version: artifact.version,
      platform,
      arch,
    });
    for (const candidate of candidates) {
      try {
        await fs.access(cache.pathOf(candidate));
        entry = candidate;
        break;
      } catch {
        // Stale entry: fall through to downloading.
      }
    }
  }

  // The cached entry is stale when the manifest now points somewhere else.
  const manifestChanged = Boolean(
    entry &&
      (entry.url !== artifact.url ||
        (artifact.sha256 && entry.sha256 !== artifact.sha256)),
  );

  const storeInCache = options.storeInCache !== false;

  if (entry && !manifestChanged && !options.refresh && storeInCache) {
    await cache.touch(key);
    onEvent({ type: "cache-hit", app: manifest.id, path: cache.pathOf(entry) });
    return { path: cache.pathOf(entry), fromCache: true, status: "hit" };
  }
  // No-cache mode (storeInCache: false) prefers a fresh download but keeps
  // the entry as an offline fallback; refresh always re-downloads.

  const url = artifact.url;
  if (!url) {
    throw new Error(`No download URL for ${manifest.id} (${platform}/${arch})`);
  }

  const downloadDir = options.downloadDir ?? defaultDownloadDir(cache);
  await fs.mkdir(downloadDir, { recursive: true });
  const dest = path.join(downloadDir, `${manifest.id}-${artifact.version}.installer`);

  onEvent({ type: "download-start", app: manifest.id, url });
  let download: Awaited<ReturnType<typeof downloadFile>>;
  try {
    download = await downloadFile(url, dest, {
      expectedSha256: artifact.sha256,
      fetchFn: options.fetchFn,
      onProgress: (progress) =>
        onEvent({
          type: "download-progress",
          app: manifest.id,
          url,
          ...progress,
        }),
    });
  } catch (error) {
    // Offline / unreachable: fall back to a cached installer rather than
    // blocking the install — the cache is a safety net even when caching is
    // turned off for this run.
    if (entry) {
      onEvent({
        type: "warn",
        message: `${manifest.id}: download failed (${(error as Error).message}) — using the cached installer`,
      });
      return {
        path: cache.pathOf(entry),
        fromCache: true,
        status: "hit",
        note: "installed from cache (offline)",
      };
    }
    throw error;
  }
  onEvent({
    type: "download-done",
    app: manifest.id,
    path: download.path,
    sha256: download.sha256,
  });

  // Explicit refresh with an unchanged download: keep the old entry fresh.
  if (entry && !manifestChanged && entry.sha256 === download.sha256) {
    await fs.rm(download.path, { force: true });
    if (storeInCache) await cache.touch(key);
    onEvent({ type: "cache-hit", app: manifest.id, path: cache.pathOf(entry) });
    return { path: cache.pathOf(entry), fromCache: true, status: "current" };
  }

  if (!storeInCache) {
    // Leave no cache footprint — the download lives in the temp dir only.
    return { path: download.path, fromCache: false, status: "downloaded" };
  }

  const stored = await cache.add({
    id: manifest.id,
    name: manifest.name,
    version: artifact.version,
    platform,
    arch,
    url,
    file: download.path,
    sha256: download.sha256,
    verified: Boolean(artifact.sha256),
  });
  return {
    path: cache.pathOf(stored),
    fromCache: false,
    status: entry || manifestChanged ? "updated" : "cached",
  };
}

/** Install every app in a bundle (per-item errors do not abort the run). */
export async function installApps(
  bundle: Bundle,
  options: InstallAppsOptions,
): Promise<InstallAppsResult> {
  const target = options.target ?? detectTarget();
  const onEvent = options.onEvent ?? noopEventHandler;
  const cache = options.cache ?? new InstallerCache(getConfig().cacheDir);

  const plan = await resolveBundle(bundle, options.catalog, target);
  const items: InstallItemResult[] = [];

  for (const skip of plan.skipped) {
    items.push({
      id: skip.id,
      name: skip.id,
      status: "skipped",
      message: skip.reason,
    });
    onEvent({ type: "warn", message: `${skip.id}: ${skip.reason}` });
  }

  for (const item of plan.items) {
    onEvent({ type: "resolve", app: item.manifest.id });
    try {
      let filePath: string | undefined;
      let fromCache = false;

      if (item.needsDownload) {
        await cache.init();
        const ensured = await ensureArtifact(item, {
          ...options,
          target,
          cache,
          onEvent,
        });
        filePath = ensured.path;
        fromCache = ensured.fromCache;
      }

      const method = item.needsDownload
        ? item.artifact.format
        : `${item.artifact.format}:${item.artifact.packageId}`;
      onEvent({ type: "install-start", app: item.manifest.id, method });

      const installed = await installArtifact(item, filePath, () =>
        onEvent({ type: "elevation-required", app: item.manifest.id }),
      );
      onEvent({
        type: "install-done",
        app: item.manifest.id,
        exitCode: installed.result.code,
      });

      items.push({
        id: item.manifest.id,
        name: item.manifest.name,
        status: "installed",
        method: installed.method,
        fromCache,
      });
    } catch (error) {
      const message = (error as Error).message;
      onEvent({ type: "error", app: item.manifest.id, message });
      items.push({
        id: item.manifest.id,
        name: item.manifest.name,
        status: "failed",
        message,
      });
    }
  }

  return { plan, items };
}
