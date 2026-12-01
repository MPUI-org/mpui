import fs from "node:fs/promises";
import { safeParseManifest, type CatalogSource } from "./catalog-client.js";
import {
  MANIFEST_SCHEMA_VERSION,
  type AppManifest,
  type BundleApp,
  type CatalogAppEntry,
  type CatalogIndex,
  type PlatformId,
} from "./manifest.js";

/**
 * "Bundled installer" support: a generated MPUI executable is the normal MPUI
 * binary with a small trailer appended:
 *
 *   [ MPUI executable ][ "MPUIBUNDLE1" ][ uint32 LE length ][ JSON payload ]
 *
 * The payload carries the selected apps AND their manifests, so the generated
 * installer runs even fully offline. The trailer never interferes with normal
 * CLI usage: it is only read when the executable starts without arguments.
 */

export const BUNDLE_TRAILER_MAGIC = "MPUIBUNDLE1";
const MAGIC = Buffer.from(BUNDLE_TRAILER_MAGIC, "ascii");
const MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;

export interface BundledPayload {
  schemaVersion: number;
  kind: "mpui-bundle-trailer";
  name: string;
  createdAt?: string;
  apps: BundleApp[];
  /**
   * Cache installers on the target PC for offline re-installs (default true).
   * Set to false for one-shot installs that leave no installer cache behind.
   */
  cache?: boolean;
  /** app id -> manifest text (YAML or JSON; parsed at install time). */
  manifests: Record<string, string>;
}

/** Build the trailer bytes for a payload. */
export function encodeBundledPayload(payload: BundledPayload): Buffer {
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  if (json.length > MAX_PAYLOAD_BYTES) {
    throw new Error(`Bundled payload too large (${json.length} bytes)`);
  }
  const head = Buffer.alloc(MAGIC.length + 4);
  MAGIC.copy(head, 0);
  head.writeUInt32LE(json.length, MAGIC.length);
  return Buffer.concat([head, json]);
}

function isValidPayload(value: unknown): value is BundledPayload {
  const p = value as BundledPayload | null;
  return Boolean(
    p &&
      p.kind === "mpui-bundle-trailer" &&
      typeof p.name === "string" &&
      Array.isArray(p.apps) &&
      p.apps.every((a) => a && typeof a.id === "string") &&
      p.manifests &&
      typeof p.manifests === "object",
  );
}

/** Whether a payload wants installers cached (default: yes). */
export function payloadCachesInstallers(payload: BundledPayload): boolean {
  return payload.cache !== false;
}

/** Locate and parse the trailer at the end of a binary buffer. */
export function findBundledPayload(buf: Buffer): BundledPayload | null {
  let idx = buf.lastIndexOf(MAGIC);
  while (idx !== -1) {
    const lenPos = idx + MAGIC.length;
    if (lenPos + 4 <= buf.length) {
      const len = buf.readUInt32LE(lenPos);
      const start = lenPos + 4;
      if (len <= MAX_PAYLOAD_BYTES && start + len === buf.length) {
        try {
          const parsed: unknown = JSON.parse(
            buf.subarray(start, start + len).toString("utf8"),
          );
          if (isValidPayload(parsed)) return parsed;
        } catch {
          // fall through to the next candidate
        }
      }
    }
    idx = buf.lastIndexOf(MAGIC, idx - 1);
  }
  return null;
}

/** Read the trailer from an executable (reads only the file tail). */
export async function readBundledPayload(
  file: string,
): Promise<BundledPayload | null> {
  const stat = await fs.stat(file);
  const tail = Math.min(
    stat.size,
    MAX_PAYLOAD_BYTES + MAGIC.length + 4,
  );
  const handle = await fs.open(file, "r");
  try {
    const buf = Buffer.alloc(tail);
    await handle.read(buf, 0, tail, stat.size - tail);
    return findBundledPayload(buf);
  } finally {
    await handle.close();
  }
}

/** Append a trailer to a template executable and write the result. */
export async function writeBundledExecutable(
  templateFile: string,
  outFile: string,
  payload: BundledPayload,
): Promise<void> {
  const template = await fs.readFile(templateFile);
  if (findBundledPayload(template)) {
    throw new Error(
      `Template ${templateFile} already contains a bundle — use a clean template`,
    );
  }
  await fs.writeFile(
    outFile,
    Buffer.concat([template, encodeBundledPayload(payload)]),
  );
}

/**
 * Catalog source backed by the embedded manifests of a generated installer:
 * makes `mpui install` work with no network access at all.
 */
export class EmbeddedCatalog implements CatalogSource {
  constructor(private readonly payload: BundledPayload) {}

  async getIndex(): Promise<CatalogIndex> {
    const apps: CatalogAppEntry[] = [];
    for (const [id, text] of Object.entries(this.payload.manifests)) {
      try {
        const manifest = safeParseManifest(text, `embedded/${id}`);
        apps.push(this.entryOf(manifest));
      } catch {
        // Unparseable manifests are omitted from the index.
      }
    }
    return { schemaVersion: MANIFEST_SCHEMA_VERSION, apps };
  }

  async list(query?: string): Promise<CatalogAppEntry[]> {
    const index = await this.getIndex();
    if (!query) return index.apps;
    const q = query.toLowerCase();
    return index.apps.filter((app) =>
      [app.id, app.name, app.description, ...app.categories]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }

  async getManifest(id: string): Promise<AppManifest> {
    const text = this.payload.manifests[id];
    if (text === undefined) {
      throw new Error(`App "${id}" is not bundled in this installer`);
    }
    return safeParseManifest(text, `embedded/${id}`);
  }

  private entryOf(manifest: AppManifest): CatalogAppEntry {
    return {
      id: manifest.id,
      name: manifest.name,
      vendor: manifest.vendor,
      description: manifest.description,
      categories: manifest.categories,
      tags: manifest.tags,
      platforms: Object.keys(manifest.platforms) as PlatformId[],
      manifest: `embedded/${manifest.id}`,
    };
  }
}

/** Build a payload from a selection + fetched manifest texts. */
export function makeBundledPayload(input: {
  name: string;
  apps: BundleApp[];
  manifests: Record<string, string>;
  cache?: boolean;
}): BundledPayload {
  return {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    kind: "mpui-bundle-trailer",
    name: input.name,
    createdAt: new Date().toISOString(),
    apps: input.apps,
    cache: input.cache !== false,
    manifests: input.manifests,
  };
}
