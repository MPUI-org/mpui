import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ChecksumError, downloadFile, hashFile } from "../dist/download.js";

function stubFetch(body, { status = 200, headers = {} } = {}) {
  return async () =>
    new Response(body, {
      status,
      headers: { "content-length": String(body.length), ...headers },
    });
}

test("downloadFile writes the file and reports the sha256", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-dl-test-"));
  try {
    const dest = path.join(dir, "out.bin");
    const result = await downloadFile("https://example.com/x", dest, {
      fetchFn: stubFetch("hello world"),
    });
    assert.equal(await fs.readFile(dest, "utf8"), "hello world");
    assert.equal(result.bytes, 11);
    assert.equal(result.sha256, await hashFile(dest));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("downloadFile verifies checksums and rejects mismatches", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-dl-test-"));
  try {
    const dest = path.join(dir, "out.bin");
    const good = await downloadFile("https://example.com/x", dest, {
      fetchFn: stubFetch("hello world"),
      expectedSha256:
        "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9",
    });
    assert.equal(good.bytes, 11);

    // A failing download must leave no file behind.
    const dest2 = path.join(dir, "out2.bin");
    await assert.rejects(
      downloadFile("https://example.com/x", dest2, {
        fetchFn: stubFetch("hello world"),
        expectedSha256: "0".repeat(64),
      }),
      ChecksumError,
    );
    await assert.rejects(fs.access(dest2));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("downloadFile fails on HTTP errors", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "mpui-dl-test-"));
  try {
    await assert.rejects(
      downloadFile("https://example.com/x", path.join(dir, "out.bin"), {
        fetchFn: stubFetch("nope", { status: 404 }),
      }),
      /404/,
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
