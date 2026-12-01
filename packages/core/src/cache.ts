import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { ArchId, PlatformId } from "./manifest.js";
import { hashFile } from "./download.js";

/**
 * Installer cache: stores downloaded installers so they only need to be
 * fetched once. Re-installs and offline installs reuse the cached files.
 *
 * Layout:
 *   <root>/index.json          cache metadata
 *   <root>/objects/<file>      cached installers
 */

export interface CacheEntry {
  key: string;
  id: string;
  /** App display name (kept so the cache folder is self-describing). */
  name?: string;
  version: string;
  platform: PlatformId;
  arch: ArchId;
  url: string;
  sha256?: string;
  sizeBytes: number;
  fileName: string;
  cachedAt: string;
  lastUsedAt: string;
  verified: boolean;
}

interface CacheIndexFile {
  schemaVersion: 1;
  entries: CacheEntry[];
}

export interface CacheQuery {
  id: string;
  version?: string;
  platform?: PlatformId;
  arch?: ArchId;
}

export function cacheKey(
  id: string,
  version: string,
  platform: PlatformId,
  arch: ArchId,
): string {
  return `${id}@${version}:${platform}-${arch}`;
}

function urlHash(url: string): string {
  return createHash("sha256").update(url).digest("hex").slice(0, 10);
}

function safeFilePart(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_");
}

export class InstallerCache {
  constructor(readonly rootDir: string) {}

  get objectsDir(): string {
    return path.join(this.rootDir, "objects");
  }

  private get indexFile(): string {
    return path.join(this.rootDir, "index.json");
  }

  async init(): Promise<void> {
    await fs.mkdir(this.objectsDir, { recursive: true });
    try {
      await fs.access(this.indexFile);
    } catch {
      await this.saveIndex({ schemaVersion: 1, entries: [] });
    }
    // Self-heal: if the index is empty but meta files exist (e.g. the folder
    // was copied from another machine), rebuild the index from them.
    const index = await this.loadIndex();
    if (index.entries.length === 0) {
      const rebuilt = await this.rebuildFromMeta();
      if (rebuilt.length > 0) {
        await this.saveIndex({ schemaVersion: 1, entries: rebuilt });
      }
    }
  }

  /** Rebuild cache metadata from the <file>.meta.json files in objects/. */
  async rebuildFromMeta(): Promise<CacheEntry[]> {
    const entries: CacheEntry[] = [];
    let names: string[] = [];
    try {
      names = await fs.readdir(this.objectsDir);
    } catch {
      return entries;
    }
    for (const name of names) {
      if (!name.endsWith(".meta.json")) continue;
      try {
        const raw = await fs.readFile(path.join(this.objectsDir, name), "utf8");
        const entry = JSON.parse(raw) as CacheEntry;
        if (entry && entry.fileName) entries.push(entry);
      } catch {
        // ignore broken meta files
      }
    }
    return entries;
  }

  /** Persist an entry's metadata next to its installer file. */
  private async saveMeta(entry: CacheEntry): Promise<void> {
    const metaFile = path.join(this.objectsDir, `${entry.fileName}.meta.json`);
    await fs.writeFile(metaFile, JSON.stringify(entry, null, 2), "utf8");
  }

  private async loadIndex(): Promise<CacheIndexFile> {
    try {
      const raw = await fs.readFile(this.indexFile, "utf8");
      const parsed = JSON.parse(raw) as CacheIndexFile;
      return { schemaVersion: 1, entries: parsed.entries ?? [] };
    } catch {
      return { schemaVersion: 1, entries: [] };
    }
  }

  private async saveIndex(index: CacheIndexFile): Promise<void> {
    await fs.mkdir(this.rootDir, { recursive: true });
    await fs.writeFile(this.indexFile, JSON.stringify(index, null, 2));
  }

  async list(): Promise<CacheEntry[]> {
    return (await this.loadIndex()).entries;
  }

  async find(query: CacheQuery): Promise<CacheEntry[]> {
    const entries = await this.list();
    return entries.filter(
      (entry) =>
        entry.id === query.id &&
        (!query.version || entry.version === query.version) &&
        (!query.platform || entry.platform === query.platform) &&
        (!query.arch || entry.arch === query.arch),
    );
  }

  pathOf(entry: CacheEntry): string {
    return path.join(this.objectsDir, entry.fileName);
  }

  /**
   * Move a fully downloaded file into the cache and record it.
   * Replaces any previous entry with the same key.
   */
  async add(input: {
    id: string;
    name?: string;
    version: string;
    platform: PlatformId;
    arch: ArchId;
    url: string;
    file: string;
    sha256: string;
    verified: boolean;
  }): Promise<CacheEntry> {
    await this.init();
    const ext = path.extname(new URL(input.url).pathname) || ".bin";
    const fileName = `${safeFilePart(input.id)}-${safeFilePart(input.version)}-${input.platform}-${input.arch}-${urlHash(input.url)}${ext}`;
    const dest = path.join(this.objectsDir, fileName);

    await fs.rm(dest, { force: true });
    await fs.copyFile(input.file, dest);
    await fs.rm(input.file, { force: true });

    const now = new Date().toISOString();
    const stat = await fs.stat(dest);
    const previous = (await this.loadIndex()).entries.find(
      (e) => e.fileName === fileName,
    );
    const entry: CacheEntry = {
      key: cacheKey(input.id, input.version, input.platform, input.arch),
      id: input.id,
      name: input.name,
      version: input.version,
      platform: input.platform,
      arch: input.arch,
      url: input.url,
      sha256: input.sha256,
      sizeBytes: stat.size,
      fileName,
      cachedAt: previous?.cachedAt ?? now,
      lastUsedAt: now,
      verified: input.verified,
    };

    const index = await this.loadIndex();
    // Replace by key (same app/version/target) and by fileName (same URL):
    // both can collide with a differently-named previous download.
    const replaced = index.entries.filter(
      (e) =>
        (e.key === entry.key || e.fileName === entry.fileName) &&
        e.fileName !== entry.fileName,
    );
    for (const old of replaced) {
      await fs.rm(this.pathOf(old), { force: true });
      await fs.rm(path.join(this.objectsDir, `${old.fileName}.meta.json`), {
        force: true,
      });
    }
    index.entries = index.entries.filter(
      (e) => e.key !== entry.key && e.fileName !== entry.fileName,
    );
    index.entries.push(entry);
    await this.saveIndex(index);
    await this.saveMeta(entry);
    return entry;
  }

  /** Mark an entry as freshly used (affects LRU pruning). */
  async touch(key: string): Promise<void> {
    const index = await this.loadIndex();
    const entry = index.entries.find((e) => e.key === key);
    if (entry) {
      entry.lastUsedAt = new Date().toISOString();
      await this.saveIndex(index);
      await this.saveMeta(entry);
    }
  }

  /** Verify all cached files (existence + checksum when known). */
  async verify(): Promise<{ ok: CacheEntry[]; corrupt: CacheEntry[] }> {
    const ok: CacheEntry[] = [];
    const corrupt: CacheEntry[] = [];
    for (const entry of await this.list()) {
      const file = this.pathOf(entry);
      try {
        const stat = await fs.stat(file);
        if (entry.sha256) {
          const actual = await hashFile(file);
          if (actual !== entry.sha256.toLowerCase()) {
            corrupt.push(entry);
            continue;
          }
          entry.verified = true;
        }
        if (stat.size !== entry.sizeBytes) {
          corrupt.push(entry);
          continue;
        }
        ok.push(entry);
      } catch {
        corrupt.push(entry);
      }
    }
    return { ok, corrupt };
  }

  /** Total size of all cached installers, in bytes. */
  async totalBytes(): Promise<number> {
    return (await this.list()).reduce((sum, entry) => sum + entry.sizeBytes, 0);
  }

  /**
   * Remove old entries (LRU first) until the cache fits the given limits.
   * Returns the removed entries.
   */
  async prune(options: {
    maxBytes?: number;
    maxAgeDays?: number;
  }): Promise<CacheEntry[]> {
    const index = await this.loadIndex();
    const removed: CacheEntry[] = [];

    if (options.maxAgeDays && options.maxAgeDays > 0) {
      const cutoff = Date.now() - options.maxAgeDays * 24 * 60 * 60 * 1000;
      const keep: CacheEntry[] = [];
      for (const entry of index.entries) {
        if (new Date(entry.lastUsedAt).getTime() < cutoff) {
          removed.push(entry);
        } else {
          keep.push(entry);
        }
      }
      index.entries = keep;
    }

    if (options.maxBytes && options.maxBytes > 0) {
      let total = index.entries.reduce((sum, e) => sum + e.sizeBytes, 0);
      const byLru = [...index.entries].sort(
        (a, b) => new Date(a.lastUsedAt).getTime() - new Date(b.lastUsedAt).getTime(),
      );
      for (const entry of byLru) {
        if (total <= options.maxBytes) break;
        removed.push(entry);
        total -= entry.sizeBytes;
        index.entries = index.entries.filter((e) => e.key !== entry.key);
      }
    }

    for (const entry of removed) {
      await fs.rm(this.pathOf(entry), { force: true });
      await fs.rm(path.join(this.objectsDir, `${entry.fileName}.meta.json`), {
        force: true,
      });
    }
    await this.saveIndex(index);
    return removed;
  }

  /** Delete every cached installer. */
  async clear(): Promise<void> {
    await fs.rm(this.objectsDir, { recursive: true, force: true });
    await fs.mkdir(this.objectsDir, { recursive: true });
    await this.saveIndex({ schemaVersion: 1, entries: [] });
  }
}
