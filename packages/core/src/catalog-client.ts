import {
  appManifestSchema,
  bundleSchema,
  catalogIndexSchema,
  type AppManifest,
  type Bundle,
  type CatalogAppEntry,
  type CatalogIndex,
} from "./manifest.js";
import { parse as parseYaml } from "yaml";

/** Shared (browser + node) catalog access over raw.githubusercontent.com. */

export const DEFAULT_CATALOG_URL =
  "https://raw.githubusercontent.com/MPUI-org/mpui-catalog/main";

export interface CatalogClientOptions {
  /** Base URL of the catalog, e.g. https://raw.githubusercontent.com/<owner>/mpui-catalog/main */
  baseUrl?: string;
  /** Custom fetch implementation (defaults to global fetch). */
  fetchFn?: typeof fetch;
}

export class CatalogError extends Error {}

export interface CatalogSource {
  getIndex(options?: { refresh?: boolean }): Promise<CatalogIndex>;
  list(query?: string): Promise<CatalogAppEntry[]>;
  getManifest(id: string): Promise<AppManifest>;
}

/**
 * Tries the primary source and transparently falls back to a secondary one
 * (e.g. remote catalog -> offline snapshot when there is no connectivity).
 */
export class FallbackCatalog implements CatalogSource {
  constructor(
    private readonly primary: CatalogSource,
    private readonly fallback: CatalogSource,
    private readonly onFallback?: (error: Error) => void,
  ) {}

  async getIndex(options?: { refresh?: boolean }): Promise<CatalogIndex> {
    try {
      return await this.primary.getIndex(options);
    } catch (error) {
      this.onFallback?.(error as Error);
      return this.fallback.getIndex(options);
    }
  }

  async list(query?: string): Promise<CatalogAppEntry[]> {
    try {
      return await this.primary.list(query);
    } catch (error) {
      this.onFallback?.(error as Error);
      return this.fallback.list(query);
    }
  }

  async getManifest(id: string): Promise<AppManifest> {
    try {
      return await this.primary.getManifest(id);
    } catch (error) {
      this.onFallback?.(error as Error);
      return this.fallback.getManifest(id);
    }
  }
}

export class CatalogClient implements CatalogSource {
  readonly baseUrl: string;
  private readonly fetchFn: typeof fetch;
  private indexCache?: CatalogIndex;
  private readonly manifestCache = new Map<string, AppManifest>();

  constructor(options: CatalogClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_CATALOG_URL).replace(/\/+$/, "");
    // Bind to globalThis: calling an unbound `fetch` reference throws
    // "Illegal invocation" in browsers.
    this.fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);
  }

  private async fetchText(path: string): Promise<string> {
    const url = `${this.baseUrl}/${path.replace(/^\/+/, "")}`;
    let response: Response;
    try {
      response = await this.fetchFn(url);
    } catch (error) {
      throw new CatalogError(
        `Failed to reach catalog at ${url}: ${(error as Error).message}`,
      );
    }
    if (!response.ok) {
      throw new CatalogError(
        `Catalog request failed (${response.status}) for ${url}`,
      );
    }
    return response.text();
  }

  /** Fetch and validate the catalog index. Cached per client instance. */
  async getIndex(options: { refresh?: boolean } = {}): Promise<CatalogIndex> {
    if (this.indexCache && !options.refresh) return this.indexCache;
    const text = await this.fetchText("index.json");
    const parsed = catalogIndexSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      throw new CatalogError(
        `Invalid catalog index: ${parsed.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")}`,
      );
    }
    this.indexCache = parsed.data;
    return parsed.data;
  }

  /** List catalog entries, optionally filtered by a search query. */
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

  /** Fetch and validate one app manifest by id. */
  async getManifest(id: string): Promise<AppManifest> {
    const cached = this.manifestCache.get(id);
    if (cached) return cached;
    const index = await this.getIndex();
    const entry = index.apps.find((app) => app.id === id);
    if (!entry) {
      throw new CatalogError(
        `Unknown app "${id}". Run "mpui search ${id}" to find matches.`,
      );
    }
    const text = await this.fetchText(entry.manifest);
    const parsed = safeParseManifest(text, entry.manifest);
    if (parsed.id !== entry.id) {
      throw new CatalogError(
        `Manifest id "${parsed.id}" does not match catalog entry "${entry.id}"`,
      );
    }
    this.manifestCache.set(id, parsed);
    return parsed;
  }

  /** Parse a bundle from a JSON string (e.g. a .mpuibundle file). */
  static parseBundle(text: string): Bundle {
    const parsed = bundleSchema.safeParse(JSON.parse(text));
    if (!parsed.success) {
      throw new CatalogError(
        `Invalid bundle: ${parsed.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")}`,
      );
    }
    return parsed.data;
  }
}

export function safeParseManifest(text: string, source: string): AppManifest {
  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (error) {
    throw new CatalogError(
      `Failed to parse YAML for ${source}: ${(error as Error).message}`,
    );
  }
  const parsed = appManifestSchema.safeParse(raw);
  if (!parsed.success) {
    throw new CatalogError(
      `Invalid manifest ${source}: ${parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`,
    );
  }
  return parsed.data;
}
