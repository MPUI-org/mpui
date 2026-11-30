import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  EmbeddedCatalog,
  encodeBundledPayload,
  findBundledPayload,
  makeBundledPayload,
  readBundledPayload,
  writeBundledExecutable,
} from "../dist/bundled.js";

const manifestText = `
schemaVersion: 1
id: demo
name: Demo App
description: A demo
categories: [tools]
platforms:
  windows:
    x64:
      version: "1.0"
      url: https://example.com/demo.exe
      format: exe
      silentArgs: /S
`;

function payload() {
  return makeBundledPayload({
    name: "My Selection",
    apps: [{ id: "demo" }],
    manifests: { demo: manifestText },
  });
}

test("trailer round-trip: encode -> find -> parse", () => {
  const exe = Buffer.concat([Buffer.from("MZ-fake-binary"), Buffer.alloc(100)]);
  const trailer = encodeBundledPayload(payload());
  const full = Buffer.concat([exe, trailer]);

  assert.equal(findBundledPayload(exe), null);
  const found = findBundledPayload(full);
  assert.equal(found.name, "My Selection");
  assert.deepEqual(found.apps, [{ id: "demo" }]);
  assert.ok(found.manifests.demo.includes("demo.exe"));
});

test("magic text inside the payload does not confuse the reader", () => {
  const p = payload();
  p.manifests.demo = `${manifestText}\n# MPUIBUNDLE1 trick`;
  const full = Buffer.concat([Buffer.from("MZ"), encodeBundledPayload(p)]);
  assert.equal(findBundledPayload(full).name, "My Selection");
});

test("writeBundledExecutable appends and readBundledPayload reads the tail", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-bundled-test-"));
  try {
    const template = path.join(dir, "template.exe");
    await fs.writeFile(template, "MZ-clean-template");
    const out = path.join(dir, "out.exe");
    await writeBundledExecutable(template, out, payload());

    const read = await readBundledPayload(out);
    assert.equal(read.name, "My Selection");
    assert.equal((await fs.stat(out)).size > (await fs.stat(template)).size, true);

    // Templates that already carry a bundle are refused.
    await assert.rejects(writeBundledExecutable(out, path.join(dir, "x.exe"), payload()), /already contains a bundle/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("EmbeddedCatalog serves the embedded manifests offline", async () => {
  const catalog = new EmbeddedCatalog(payload());
  const index = await catalog.getIndex();
  assert.equal(index.apps.length, 1);
  assert.equal(index.apps[0].name, "Demo App");

  const manifest = await catalog.getManifest("demo");
  assert.equal(manifest.platforms.windows.x64.format, "exe");

  await assert.rejects(catalog.getManifest("missing"), /not bundled/);
  assert.equal((await catalog.list("demo")).length, 1);
  assert.equal((await catalog.list("zzz")).length, 0);
});
