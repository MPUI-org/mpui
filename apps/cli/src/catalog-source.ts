import path from "node:path";
import fs from "node:fs";
import {
  CatalogClient,
  FallbackCatalog,
  InstallerCache,
  LocalCatalog,
  getConfig,
  mpuiHome,
  type CatalogSource,
} from "@mpui/core";

/** Wiring between CLI commands and the core engine. */

export function snapshotDir(): string {
  return path.join(mpuiHome(), "catalog-snapshot");
}

/** The configured primary catalog (remote or local dev directory). */
export function createRemoteCatalog(): CatalogSource {
  const config = getConfig();
  return config.catalogDir
    ? new LocalCatalog(config.catalogDir)
    : new CatalogClient({ baseUrl: config.catalogUrl });
}

/**
 * The catalog used by commands:
 * - `MPUI_OFFLINE=1` / `--offline`: local snapshot only
 * - otherwise: remote catalog, transparently falling back to the snapshot
 *   when the network (or GitHub) is unavailable
 */
export function createCatalog(): CatalogSource {
  const offline = process.env.MPUI_OFFLINE === "1";
  const snapshotPath = snapshotDir();
  const snapshotAvailable = fs.existsSync(path.join(snapshotPath, "index.json"));

  if (offline) {
    if (!snapshotAvailable) {
      throw new Error(
        "Offline mode is on but no catalog snapshot exists. Run \"mpui catalog snapshot\" while connected first.",
      );
    }
    return new LocalCatalog(snapshotPath);
  }

  const remote = createRemoteCatalog();
  if (!snapshotAvailable) return remote;

  return new FallbackCatalog(remote, new LocalCatalog(snapshotPath));
}

export function createCache(): InstallerCache {
  return new InstallerCache(getConfig().cacheDir);
}
