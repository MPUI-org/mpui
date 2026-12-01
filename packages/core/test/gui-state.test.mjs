import { test } from "node:test";
import assert from "node:assert/strict";
import { GuiStateTracker } from "../dist/gui-state.js";

function tracker() {
  return new GuiStateTracker("Demo — MPUI Installer", [
    { id: "firefox", name: "Firefox" },
    { id: "vlc", name: "VLC media player" },
  ]);
}

test("gui tracker starts all apps waiting at 0%", () => {
  const state = tracker().state;
  assert.equal(state.phase, "waiting");
  assert.equal(state.overallPercent, 0);
  assert.deepEqual(state.apps.map((a) => a.phase), ["waiting", "waiting"]);
});

test("gui tracker begin() moves to installing", () => {
  const t = tracker();
  t.begin("Working…");
  assert.equal(t.state.phase, "installing");
  assert.equal(t.state.message, "Working…");
});

test("gui tracker maps engine events to app phases", () => {
  const t = tracker();
  t.apply({ type: "resolve", app: "firefox" });
  t.apply({ type: "cache-hit", app: "firefox", path: "/x" });
  t.apply({ type: "download-start", app: "firefox", url: "https://x" });
  t.apply({
    type: "download-progress",
    app: "firefox",
    url: "https://x",
    receivedBytes: 50,
    totalBytes: 100,
  });
  t.apply({ type: "download-done", app: "firefox", path: "/x", sha256: "ab" });
  t.apply({ type: "install-start", app: "firefox", method: "exe-silent" });
  t.apply({ type: "install-done", app: "firefox", exitCode: 0 });

  const state = t.state;
  assert.equal(state.apps[0].phase, "done");
  assert.equal(state.apps[0].message, "installed");
  assert.equal(state.apps[1].phase, "waiting");
  assert.equal(state.overallPercent, 50);
});

test("gui tracker reports failures and finishes", () => {
  const t = tracker();
  t.apply({ type: "error", app: "firefox", message: "boom" });
  t.finish([
    { id: "firefox", name: "Firefox", status: "failed", message: "boom" },
    { id: "vlc", name: "VLC media player", status: "installed" },
  ]);

  const state = t.state;
  assert.equal(state.phase, "done");
  assert.equal(state.ok, false);
  assert.equal(state.overallPercent, 100);
  assert.equal(state.apps[0].phase, "failed");
  assert.equal(state.apps[1].phase, "done");
  assert.match(state.message, /errors/i);
});

test("gui tracker shows the UAC wait during installation", () => {
  const t = tracker();
  t.begin();
  t.apply({ type: "install-start", app: "firefox", method: "exe-silent" });
  t.apply({ type: "elevation-required", app: "firefox" });

  const state = t.state;
  assert.equal(state.apps[0].phase, "installing");
  assert.match(state.apps[0].message, /admin approval/);
  assert.match(state.message, /administrator approval/);

  t.apply({ type: "install-done", app: "firefox", exitCode: 0 });
  assert.equal(t.state.apps[0].phase, "done");
});

test("gui tracker counts skipped apps as terminal", () => {
  const t = tracker();
  t.finish([
    { id: "firefox", name: "Firefox", status: "skipped", message: "no build" },
    { id: "vlc", name: "VLC media player", status: "installed" },
  ]);
  const state = t.state;
  assert.equal(state.overallPercent, 100);
  assert.equal(state.ok, true);
  assert.equal(state.apps[0].phase, "skipped");
});
