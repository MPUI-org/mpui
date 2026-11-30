import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveBundle } from "../dist/plan.js";

function fakeCatalog(manifests) {
  return {
    async getIndex() {
      return {
        schemaVersion: 1,
        apps: Object.keys(manifests).map((id) => ({
          id,
          name: id,
          description: "",
          categories: [],
          tags: [],
          platforms: ["windows"],
          manifest: `apps/${id}.yaml`,
        })),
      };
    },
    async list() {
      return (await this.getIndex()).apps;
    },
    async getManifest(id) {
      const manifest = manifests[id];
      if (!manifest) throw new Error(`Unknown app "${id}"`);
      return manifest;
    },
  };
}

function manifest(id, platforms) {
  return {
    schemaVersion: 1,
    id,
    name: id,
    description: "",
    categories: [],
    tags: [],
    platforms,
  };
}

const target = { platform: "windows", arch: "x64" };

test("resolveBundle plans downloadable and manager artifacts", async () => {
  const catalog = fakeCatalog({
    sevenzip: manifest("sevenzip", {
      windows: {
        x64: {
          version: "1.0",
          url: "https://example.com/7z.exe",
          format: "exe",
          silentArgs: "/S",
        },
      },
    }),
    git: manifest("git", {
      windows: { x64: { version: "latest", format: "winget", packageId: "Git.Git" } },
    }),
  });

  const plan = await resolveBundle(
    { schemaVersion: 1, name: "t", apps: [{ id: "sevenzip" }, { id: "git" }] },
    catalog,
    target,
  );

  assert.equal(plan.items.length, 2);
  assert.equal(plan.skipped.length, 0);
  assert.equal(plan.items[0].needsDownload, true);
  assert.equal(plan.items[1].needsDownload, false);
});

test("resolveBundle skips unknown apps and unsupported targets", async () => {
  const catalog = fakeCatalog({
    macapp: manifest("macapp", {
      macos: { universal: { version: "1.0", url: "https://example.com/a.dmg", format: "dmg" } },
    }),
  });

  const plan = await resolveBundle(
    { schemaVersion: 1, name: "t", apps: [{ id: "missing" }, { id: "macapp" }] },
    catalog,
    target,
  );

  assert.equal(plan.items.length, 0);
  assert.equal(plan.skipped.length, 2);
  assert.match(plan.skipped[0].reason, /Unknown app/);
  assert.match(plan.skipped[1].reason, /No build for windows\/x64/);
});

test("resolveBundle enforces pinned versions", async () => {
  const catalog = fakeCatalog({
    app: manifest("app", {
      windows: {
        x64: { version: "2.0", url: "https://example.com/a.exe", format: "msi" },
      },
    }),
  });

  const plan = await resolveBundle(
    { schemaVersion: 1, name: "t", apps: [{ id: "app", version: "1.0" }] },
    catalog,
    target,
  );

  assert.equal(plan.items.length, 0);
  assert.equal(plan.skipped.length, 1);
  assert.match(plan.skipped[0].reason, /serves version 2.0, requested 1.0/);
});
