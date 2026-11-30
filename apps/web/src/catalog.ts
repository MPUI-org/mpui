import {
  CatalogClient,
  DEFAULT_CATALOG_URL,
  type CatalogIndex,
} from "@mpui/core/browser";

/** Catalog access from the browser (raw.githubusercontent.com). */

export const catalog = new CatalogClient({
  baseUrl: import.meta.env.VITE_CATALOG_URL ?? DEFAULT_CATALOG_URL,
});

export function categoriesOf(index: CatalogIndex): string[] {
  return [...new Set(index.apps.flatMap((app) => app.categories))].sort();
}
