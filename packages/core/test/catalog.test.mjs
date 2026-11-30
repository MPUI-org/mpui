import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  CatalogClient,
  CatalogError,
  FallbackCatalog,
} from "../dist/catalog-client.js";
import { LocalCatalog } from "../dist/catalog-local.js";
import { writeCatalogSnapshot } from "../dist/catalog-snapshot.js";

const manifest = {
  schemaVersion: 1,
  id: "app",
  name: "App",
  description: "",
  categories: ["tools"],
  tags: [],
  platforms: {
    windows: {
      x64: {
        version: "1.0",
        url: "https://example.com/app.exe",
        format: "exe",
        silentArgs: "/S",
      },
    },
  },
};

function source(overrides = {}) {
  return {
    async getIndex() {
      return {
        schemaVersion: 1,
        apps: [
          {
            id: "app",
            name: "App",
            description: "",
            categories: ["tools"],
            tags: [],
            platforms: ["windows"],
            manifest: "apps/app.yaml",
          },
        ],
      };
    },
    async list(query) {
      const apps = (await this.getIndex()).apps;
      return query ? apps.filter((a) => a.id.includes(query)) : apps;
    },
    async getManifest(id) {
      if (id !== "app") throw new Error(`Unknown app "${id}"`);
      return manifest;
    },
    ...overrides,
  };
}

test("FallbackCatalog falls back when the primary source fails", async () => {
  let warned = 0;
  const primary = source({
    async getIndex() {
      throw new Error("network down");
    },
    async list() {
      throw new Error("network down");
    },
    async getManifest() {
      throw new Error("network down");
    },
  });
  const catalog = new FallbackCatalog(primary, source(), () => {
    warned += 1;
  });

  const index = await catalog.getIndex();
  assert.equal(index.apps.length, 1);
  assert.equal((await catalog.list()).length, 1);
  assert.equal((await catalog.getManifest("app")).name, "App");
  assert.equal(warned, 3);
});

test("CatalogClient.parseBundle rejects invalid bundles", () => {
  assert.throws(() => CatalogClient.parseBundle("{}"), CatalogError);
  const bundle = CatalogClient.parseBundle(
    JSON.stringify({ name: "B", apps: [{ id: "app" }] }),
  );
  assert.equal(bundle.apps[0].id, "app");
});

test("snapshot round-trip: writeCatalogSnapshot -> LocalCatalog", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-snap-test-"));
  try {
    const result = await writeCatalogSnapshot(source(), dir);
    assert.equal(result.apps, 1);

    const local = new LocalCatalog(dir);
    const index = await local.getIndex();
    assert.equal(index.apps[0].manifest, "apps/app.yaml");
    assert.equal((await local.list("app")).length, 1);
    const parsed = await local.getManifest("app");
    assert.equal(parsed.platforms.windows.x64.format, "exe");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
