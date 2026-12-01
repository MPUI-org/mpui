import path from "node:path";
import fs from "node:fs";
import fsp from "node:fs/promises";
import {
  CatalogClient,
  FallbackCatalog,
  InstallerCache,
  LocalCatalog,
  getConfig,
  mpuiHome,
  writeCatalogSnapshot,
  type CatalogSource,
} from "@mpui/core";

/** Wiring between CLI commands and the core engine. */

export function snapshotDir(): string {
  return path.join(mpuiHome(), "catalog-snapshot");
}

export type CatalogOrigin = "local" | "snapshot" | "remote";

/** The configured primary catalog (remote or local dev directory). */
export function createRemoteCatalog(): CatalogSource {
  const config = getConfig();
  return config.catalogDir
    ? new LocalCatalog(config.catalogDir)
    : new CatalogClient({ baseUrl: config.catalogUrl });
}

interface SharedCatalog {
  catalog: CatalogSource;
  origin: CatalogOrigin;
  fellBack: boolean;
}

let shared: SharedCatalog | null = null;

/**
 * The catalog used by commands (shared singleton):
 * - `MPUI_OFFLINE=1` / `--offline`: local snapshot only
 * - otherwise: remote catalog, transparently falling back to the snapshot
 *   when the network (or GitHub) is unavailable
 */
export function getCatalog(): SharedCatalog {
  if (shared) return shared;

  const config = getConfig();
  const offline = process.env.MPUI_OFFLINE === "1";
  const snapshotPath = snapshotDir();
  const snapshotAvailable = fs.existsSync(path.join(snapshotPath, "index.json"));

  if (config.catalogDir) {
    shared = {
      catalog: new LocalCatalog(config.catalogDir),
      origin: "local",
      fellBack: false,
    };
    return shared;
  }

  const state: SharedCatalog = {
    catalog: null as unknown as CatalogSource,
    origin: offline ? "snapshot" : "remote",
    fellBack: false,
  };

  if (offline) {
    state.catalog = new LocalCatalog(snapshotPath);
    shared = state;
    return shared;
  }

  const remote = new CatalogClient({ baseUrl: config.catalogUrl });
  state.catalog = snapshotAvailable
    ? new FallbackCatalog(remote, new LocalCatalog(snapshotPath), () => {
        state.fellBack = true;
        state.origin = "snapshot";
      })
    : remote;
  shared = state;
  return shared;
}

export function createCatalog(): CatalogSource {
  return getCatalog().catalog;
}

/** Where the catalog content is currently coming from. */
export function catalogOrigin(): CatalogOrigin {
  return getCatalog().origin;
}

let snapshotRefreshedAt = 0;

/**
 * Keep the offline snapshot warm: after a successful online lookup, refresh
 * `catalog-snapshot` at most every 24 hours so the app can fall back to a
 * cached catalog when it goes offline.
 */
export function maybeRefreshSnapshot(): void {
  const now = Date.now();
  if (now - snapshotRefreshedAt < 24 * 60 * 60 * 1000) return;
  snapshotRefreshedAt = now;

  void (async () => {
    try {
      const marker = path.join(snapshotDir(), "snapshot.json");
      let stale = true;
      try {
        const meta = JSON.parse(await fsp.readFile(marker, "utf8")) as {
          createdAt?: string;
        };
        const age = meta.createdAt
          ? now - new Date(meta.createdAt).getTime()
          : Infinity;
        stale = age > 24 * 60 * 60 * 1000;
      } catch {
        stale = true;
      }
      if (!stale) return;
      await writeCatalogSnapshot(createRemoteCatalog(), snapshotDir());
    } catch {
      // Offline or catalog unreachable — the existing snapshot stays.
    }
  })();
}

export function createCache(): InstallerCache {
  return new InstallerCache(getConfig().cacheDir);
}
