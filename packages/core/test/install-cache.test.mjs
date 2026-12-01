import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { InstallerCache } from "../dist/cache.js";
import { ensureArtifact } from "../dist/install.js";

function plannedItem() {
  return {
    requested: { id: "demo" },
    manifest: {
      schemaVersion: 1,
      id: "demo",
      name: "Demo App",
      description: "",
      categories: [],
      tags: [],
      platforms: {
        windows: {
          x64: {
            version: "1.0",
            url: "https://example.com/demo.exe",
            format: "exe",
            silentArgs: "/S",
          },
        },
      },
    },
    artifact: {
      version: "1.0",
      url: "https://example.com/demo.exe",
      format: "exe",
      silentArgs: "/S",
    },
    platform: "windows",
    arch: "x64",
    needsDownload: true,
  };
}

async function makeCacheWithEntry(dir) {
  const cache = new InstallerCache(path.join(dir, "cache"));
  await cache.init();
  const tmp = path.join(dir, "seed.tmp");
  await fs.writeFile(tmp, "cached-installer-bytes");
  await cache.add({
    id: "demo",
    name: "Demo App",
    version: "1.0",
    platform: "windows",
    arch: "x64",
    url: "https://example.com/demo.exe",
    file: tmp,
    sha256: "a".repeat(64),
    verified: true,
  });
  return cache;
}

const okFetch = async () =>
  new Response("fresh-download-bytes", { status: 200 });
const failingFetch = async () => {
  throw new Error("network down");
};

test("no-cache mode: downloads fresh and leaves no cache footprint", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-nocache-test-"));
  try {
    const cache = await makeCacheWithEntry(dir);
    const ensured = await ensureArtifact(plannedItem(), {
      catalog: null,
      cache,
      storeInCache: false,
      downloadDir: path.join(dir, "dl"),
      fetchFn: okFetch,
    });
    assert.equal(ensured.status, "downloaded");
    assert.equal(ensured.fromCache, false);
    // The pre-existing entry is untouched; nothing new was stored.
    const entries = await cache.list();
    assert.equal(entries.length, 1);
    assert.equal(entries[0].sha256, "a".repeat(64));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("no-cache mode offline: falls back to the cached installer", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-nocache-test-"));
  try {
    const cache = await makeCacheWithEntry(dir);
    const ensured = await ensureArtifact(plannedItem(), {
      catalog: null,
      cache,
      storeInCache: false,
      downloadDir: path.join(dir, "dl"),
      fetchFn: failingFetch,
    });
    assert.equal(ensured.status, "hit");
    assert.equal(ensured.fromCache, true);
    assert.match(ensured.note, /offline/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("no-cache mode offline with empty cache: the download error surfaces", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-nocache-test-"));
  try {
    const cache = new InstallerCache(path.join(dir, "cache"));
    await cache.init();
    await assert.rejects(
      ensureArtifact(plannedItem(), {
        catalog: null,
        cache,
        storeInCache: false,
        downloadDir: path.join(dir, "dl"),
        fetchFn: failingFetch,
      }),
      /network down/,
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
