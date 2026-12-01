import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { InstallerCache, cacheKey } from "../dist/cache.js";
import { hashFile } from "../dist/download.js";

async function makeCache() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-cache-test-"));
  const cache = new InstallerCache(dir);
  await cache.init();
  return { dir, cache };
}

async function addEntry(cache, id, version, content, ageDays = 0) {
  const tmp = path.join(os.tmpdir(), `mpui-dl-${id}-${version}.tmp`);
  await fs.writeFile(tmp, content);
  const entry = await cache.add({
    id,
    version,
    platform: "windows",
    arch: "x64",
    url: `https://example.com/${id}-${version}.exe`,
    file: tmp,
    sha256: await hashFile(tmp),
    verified: true,
  });
  if (ageDays > 0) {
    // Backdate lastUsedAt for LRU/age tests.
    const index = JSON.parse(await fs.readFile(path.join(cache.rootDir, "index.json"), "utf8"));
    const target = index.entries.find((e) => e.key === entry.key);
    target.lastUsedAt = new Date(Date.now() - ageDays * 24 * 60 * 60 * 1000).toISOString();
    await fs.writeFile(path.join(cache.rootDir, "index.json"), JSON.stringify(index));
  }
  return entry;
}

test("cacheKey is stable and human-readable", () => {
  assert.equal(cacheKey("7zip", "25.01", "windows", "x64"), "7zip@25.01:windows-x64");
});

test("add stores files and find locates them", async () => {
  const { dir, cache } = await makeCache();
  try {
    const entry = await addEntry(cache, "app", "1.0", "installer-bytes");
    assert.equal(entry.sizeBytes, 15);
    const found = await cache.find({ id: "app", version: "1.0", platform: "windows", arch: "x64" });
    assert.equal(found.length, 1);
    const file = cache.pathOf(found[0]);
    assert.equal(await fs.readFile(file, "utf8"), "installer-bytes");
    assert.equal((await cache.find({ id: "other" })).length, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("touch updates lastUsedAt", async () => {
  const { dir, cache } = await makeCache();
  try {
    const entry = await addEntry(cache, "app", "1.0", "x");
    const before = (await cache.list())[0].lastUsedAt;
    await new Promise((r) => setTimeout(r, 5));
    await cache.touch(entry.key);
    const after = (await cache.list())[0].lastUsedAt;
    assert.notEqual(before, after);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("prune with maxAgeDays removes old entries", async () => {
  const { dir, cache } = await makeCache();
  try {
    await addEntry(cache, "old", "1.0", "aaaa", 30);
    await addEntry(cache, "new", "1.0", "bbbb", 0);
    const removed = await cache.prune({ maxAgeDays: 7 });
    assert.equal(removed.length, 1);
    assert.equal(removed[0].id, "old");
    const left = await cache.list();
    assert.equal(left.length, 1);
    assert.equal(left[0].id, "new");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("prune with maxBytes evicts least-recently-used first", async () => {
  const { dir, cache } = await makeCache();
  try {
    await addEntry(cache, "lru", "1.0", "aaaa", 2);
    await addEntry(cache, "recent", "1.0", "bbbb", 0);
    // 8 bytes cached; cap at 5 -> exactly the LRU entry must go.
    const removed = await cache.prune({ maxBytes: 5 });
    assert.equal(removed.length, 1);
    assert.equal(removed[0].id, "lru");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("verify detects corruption and clear empties the cache", async () => {
  const { dir, cache } = await makeCache();
  try {
    const entry = await addEntry(cache, "app", "1.0", "good-bytes");
    let report = await cache.verify();
    assert.equal(report.ok.length, 1);

    await fs.writeFile(cache.pathOf(entry), "tampered");
    report = await cache.verify();
    assert.equal(report.corrupt.length, 1);

    await cache.clear();
    assert.equal((await cache.list()).length, 0);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("each entry stores a meta file beside its installer", async () => {
  const { dir, cache } = await makeCache();
  try {
    const entry = await addEntry(cache, "app", "1.0", "installer-bytes");
    const metaFile = path.join(
      cache.objectsDir,
      `${entry.fileName}.meta.json`,
    );
    const meta = JSON.parse(await fs.readFile(metaFile, "utf8"));
    assert.equal(meta.id, "app");
    assert.equal(meta.fileName, entry.fileName);
    assert.equal(meta.sha256, entry.sha256);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("index self-heals from meta files (copying the folder keeps the cache)", async () => {
  const { dir, cache } = await makeCache();
  try {
    await addEntry(cache, "app", "1.0", "installer-bytes");
    // Simulate a copied cache folder: metadata index is gone.
    await fs.rm(path.join(dir, "index.json"));

    const healed = new InstallerCache(dir);
    await healed.init();
    const entries = await healed.list();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].id, "app");
    assert.equal(entries[0].sizeBytes, 15);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("prune removes the meta file together with the installer", async () => {
  const { dir, cache } = await makeCache();
  try {
    const entry = await addEntry(cache, "old", "1.0", "aaaa", 30);
    await cache.prune({ maxAgeDays: 7 });
    await assert.rejects(fs.access(cache.pathOf(entry)));
    await assert.rejects(
      fs.access(path.join(cache.objectsDir, `${entry.fileName}.meta.json`)),
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
