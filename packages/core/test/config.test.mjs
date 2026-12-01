import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { isPortable, mpuiHome, resolveHome } from "../dist/config.js";

test("MPUI_HOME overrides everything", () => {
  const previous = process.env.MPUI_HOME;
  process.env.MPUI_HOME = path.join(os.tmpdir(), "mpui-home-override");
  try {
    assert.equal(mpuiHome(), path.join(os.tmpdir(), "mpui-home-override"));
    assert.equal(isPortable(), false);
  } finally {
    if (previous === undefined) delete process.env.MPUI_HOME;
    else process.env.MPUI_HOME = previous;
  }
});

test("marker in the working directory switches to ./data", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mpui-home-test-"));
  const previous = process.cwd();
  delete process.env.MPUI_HOME;
  try {
    fs.writeFileSync(path.join(dir, "mpui-portable.txt"), "marker");
    process.chdir(dir);
    const home = resolveHome();
    assert.equal(home.dir, path.join(dir, "data"));
    assert.equal(home.portable, true);
  } finally {
    process.chdir(previous);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("source runs without a marker fall back to ~/.mpui", () => {
  delete process.env.MPUI_HOME;
  const home = resolveHome();
  assert.equal(home.dir, path.join(os.homedir(), ".mpui"));
  assert.equal(home.portable, false);
});
