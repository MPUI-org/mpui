import fs from "node:fs/promises";
import path from "node:path";
import {
  safeParseManifest,
  type CatalogSource,
} from "./catalog-client.js";
import {
  catalogIndexSchema,
  type AppManifest,
  type CatalogAppEntry,
  type CatalogIndex,
} from "./manifest.js";

/**
 * Local catalog source: reads index.json and YAML manifests from a directory
 * on disk. Used while developing the catalog (config: `catalogDir`,
 * env: MPUI_CATALOG_DIR).
 */
export class LocalCatalog implements CatalogSource {
  constructor(readonly rootDir: string) {}

  private indexPath(): string {
    return path.join(this.rootDir, "index.json");
  }

  async getIndex(options: { refresh?: boolean } = {}): Promise<CatalogIndex> {
    void options; // Always fresh from disk; local reads are cheap.
    const text = await fs.readFile(this.indexPath(), "utf8");
    const parsed = catalogIndexSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      throw new Error(
        `Invalid local catalog index: ${parsed.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")}`,
      );
    }
    return parsed.data;
  }

  async list(query?: string): Promise<CatalogAppEntry[]> {
    const index = await this.getIndex();
    if (!query) return index.apps;
    const q = query.toLowerCase();
    return index.apps.filter((app) =>
      [app.id, app.name, app.description, app.vendor ?? "", ...app.categories]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }

  async getManifest(id: string): Promise<AppManifest> {
    const index = await this.getIndex();
    const entry = index.apps.find((app) => app.id === id);
    if (!entry) {
      throw new Error(`Unknown app "${id}" in local catalog ${this.rootDir}`);
    }
    const manifestPath = path.join(this.rootDir, entry.manifest);
    const text = await fs.readFile(manifestPath, "utf8");
    return safeParseManifest(text, entry.manifest);
  }
}
