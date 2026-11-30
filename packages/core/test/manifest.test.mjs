import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appManifestSchema,
  artifactSchema,
  bundleSchema,
  selectArtifact,
} from "../dist/manifest.js";

const exeArtifact = {
  version: "1.0",
  url: "https://example.com/app.exe",
  format: "exe",
  silentArgs: "/S",
};

test("selectArtifact prefers the exact architecture", () => {
  const manifest = {
    id: "app",
    name: "App",
    description: "",
    categories: [],
    tags: [],
    schemaVersion: 1,
    platforms: {
      windows: {
        x64: exeArtifact,
        universal: { ...exeArtifact, version: "universal" },
      },
    },
  };
  assert.equal(selectArtifact(manifest, "windows", "x64").version, "1.0");
});

test("selectArtifact falls back to universal builds", () => {
  const manifest = {
    id: "app",
    name: "App",
    description: "",
    categories: [],
    tags: [],
    schemaVersion: 1,
    platforms: {
      macos: { universal: { ...exeArtifact, format: "dmg", version: "2.0" } },
    },
  };
  assert.equal(selectArtifact(manifest, "macos", "arm64").version, "2.0");
});

test("selectArtifact returns undefined for unsupported targets", () => {
  const manifest = {
    id: "app",
    name: "App",
    description: "",
    categories: [],
    tags: [],
    schemaVersion: 1,
    platforms: { windows: { x64: exeArtifact } },
  };
  assert.equal(selectArtifact(manifest, "linux", "x64"), undefined);
  assert.equal(selectArtifact(manifest, "windows", "arm64"), undefined);
});

test("artifactSchema: file formats require a url", () => {
  const result = artifactSchema.safeParse({
    version: "1.0",
    format: "exe",
    silentArgs: "/S",
  });
  assert.equal(result.success, false);
});

test("artifactSchema: manager formats require a packageId", () => {
  assert.equal(
    artifactSchema.safeParse({ version: "latest", format: "winget" }).success,
    false,
  );
  assert.equal(
    artifactSchema.safeParse({
      version: "latest",
      format: "winget",
      packageId: "Git.Git",
    }).success,
    true,
  );
});

test("artifactSchema: sha256 must be 64 hex chars", () => {
  assert.equal(
    artifactSchema.safeParse({ ...exeArtifact, sha256: "abc" }).success,
    false,
  );
  assert.equal(
    artifactSchema.safeParse({ ...exeArtifact, sha256: "a".repeat(64) }).success,
    true,
  );
});

test("appManifestSchema validates ids and defaults", () => {
  const parsed = appManifestSchema.parse({
    id: "my-app",
    name: "My App",
    platforms: { windows: { x64: exeArtifact } },
  });
  assert.equal(parsed.schemaVersion, 1);
  assert.deepEqual(parsed.categories, []);
  assert.equal(parsed.description, "");

  assert.equal(
    appManifestSchema.safeParse({ id: "Bad Id", name: "x" }).success,
    false,
  );
});

test("bundleSchema requires at least one app and pins versions", () => {
  assert.equal(bundleSchema.safeParse({ apps: [] }).success, false);
  const parsed = bundleSchema.parse({
    apps: [{ id: "firefox" }, { id: "vlc", version: "3.0.21" }],
  });
  assert.equal(parsed.name, "MPUI bundle");
  assert.equal(parsed.apps[1].version, "3.0.21");
});
