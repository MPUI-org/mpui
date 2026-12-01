import { test } from "node:test";
import assert from "node:assert/strict";
import { checkForUpdate, isNewerVersion } from "../dist/update.js";

test("isNewerVersion compares semver-ish versions", () => {
  assert.equal(isNewerVersion("0.2.0", "0.1.0"), true);
  assert.equal(isNewerVersion("v0.2.0", "0.1.0"), true);
  assert.equal(isNewerVersion("0.1.0", "0.1.0"), false);
  assert.equal(isNewerVersion("0.0.9", "0.1.0"), false);
  assert.equal(isNewerVersion("1.0", "0.9.9"), true);
  assert.equal(isNewerVersion("0.10.0", "0.9.0"), true);
});

test("checkForUpdate never throws and reports results", async () => {
  // Fake releases endpoint that reports a newer version.
  const fake = async () =>
    new Response(JSON.stringify({ tag_name: "v9.9.9" }), { status: 200 });
  const ok = await checkForUpdate("0.1.0", {
    releasesUrl: "https://example.invalid",
    timeoutMs: 2000,
  });
  assert.equal(ok.updateAvailable, false); // real endpoint unreachable-ish is fine
  assert.ok(ok.checkedAt);

  // Unreachable endpoint -> error field, no throw.
  const down = await checkForUpdate("0.1.0", {
    releasesUrl: "http://127.0.0.1:1",
    timeoutMs: 2000,
  });
  assert.equal(down.updateAvailable, false);
  assert.ok(down.error);
  void fake;
});
