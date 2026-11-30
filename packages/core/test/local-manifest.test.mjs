import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import {
  expandPlaceholders,
  localManifestSchema,
} from "../dist/local-manifest.js";
import {
  runLocalManifest,
  validateLocalManifestText,
} from "../dist/local-install.js";

function parse(text) {
  return validateLocalManifestText(text, "test.yaml", parseYaml);
}

test("local manifest schema applies step defaults", () => {
  const manifest = parse(`
schemaVersion: 1
id: demo
name: Demo
steps:
  - type: run
    file: setup.exe
  - type: shortcut
    name: Demo
    target: app.exe
`);
  assert.equal(manifest.steps[0].args.length, 0);
  assert.equal(manifest.steps[0].elevated, false);
  assert.equal(manifest.steps[1].location, "desktop");
});

test("local manifest schema rejects unknown step types and bad ids", () => {
  assert.throws(
    () =>
      parse(`
id: demo
name: Demo
steps:
  - type: teleport
    to: moon
`),
    /Invalid local manifest/,
  );
  assert.throws(
    () =>
      parse(`
id: Bad Id
name: Demo
steps:
  - type: message
    text: hi
`),
    /Invalid local manifest/,
  );
});

test("expandPlaceholders expands known names and rejects unknown ones", () => {
  const vars = { home: "/home/u", temp: "/tmp" };
  assert.equal(
    expandPlaceholders("{{home}}/apps{{ temp }}", vars),
    "/home/u/apps/tmp",
  );
  assert.equal(expandPlaceholders("plain/path", vars), "plain/path");
  assert.throws(() => expandPlaceholders("{{nope}}", vars), /Unknown placeholder/);
});

test("dry run plans steps in order without side effects", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-local-test-"));
  try {
    const target = path.join(dir, "out");
    const manifest = localManifestSchema.parse({
      id: "demo",
      name: "Demo",
      steps: [
        { type: "mkdir", path: target },
        { type: "copy", from: "payload", to: target },
      ],
    });
    const result = await runLocalManifest(manifest, {
      manifestDir: dir,
      dryRun: true,
    });
    assert.equal(result.ok, true);
    assert.deepEqual(
      result.steps.map((s) => s.status),
      ["planned", "planned"],
    );
    await assert.rejects(fs.access(target));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("executes copy, mkdir, message and delete steps", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-local-test-"));
  try {
    await fs.mkdir(path.join(dir, "payload", "nested"), { recursive: true });
    await fs.writeFile(path.join(dir, "payload", "a.txt"), "A");
    await fs.writeFile(path.join(dir, "payload", "nested", "b.txt"), "B");

    const manifest = localManifestSchema.parse({
      id: "demo",
      name: "Demo",
      steps: [
        { type: "message", text: "installing" },
        { type: "copy", from: "payload", to: "out" },
        { type: "mkdir", path: "out/config" },
        { type: "delete", path: "out/nested/b.txt" },
      ],
    });
    const result = await runLocalManifest(manifest, { manifestDir: dir });

    assert.equal(result.ok, true);
    assert.equal(
      await fs.readFile(path.join(dir, "out", "a.txt"), "utf8"),
      "A",
    );
    await fs.access(path.join(dir, "out", "config"));
    await assert.rejects(fs.access(path.join(dir, "out", "nested", "b.txt")));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("stops after a failed step unless continueOnError is set", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-local-test-"));
  try {
    const steps = [
      {
        type: "command",
        command: process.platform === "win32" ? "exit 3" : "exit 3",
        shell: "auto",
      },
      { type: "mkdir", path: "never" },
    ];

    const stopped = await runLocalManifest(
      localManifestSchema.parse({ id: "demo", name: "Demo", steps }),
      { manifestDir: dir },
    );
    assert.equal(stopped.ok, false);
    assert.deepEqual(
      stopped.steps.map((s) => s.status),
      ["failed", "skipped"],
    );

    const continued = await runLocalManifest(
      localManifestSchema.parse({ id: "demo", name: "Demo", steps }),
      { manifestDir: dir, continueOnError: true },
    );
    assert.equal(continued.ok, false);
    assert.deepEqual(
      continued.steps.map((s) => s.status),
      ["failed", "ok"],
    );
    await fs.access(path.join(dir, "never"));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
