import {
  CatalogClient,
  InstallerCache,
  LocalCatalog,
  getConfig,
  type CatalogSource,
} from "@mpui/core";

/** Wiring between CLI commands and the core engine. */

export function createCatalog(): CatalogSource {
  const config = getConfig();
  return config.catalogDir
    ? new LocalCatalog(config.catalogDir)
    : new CatalogClient({ baseUrl: config.catalogUrl });
}

export function createCache(): InstallerCache {
  return new InstallerCache(getConfig().cacheDir);
}
