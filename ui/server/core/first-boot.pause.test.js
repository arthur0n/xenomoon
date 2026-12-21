// The reconnect kickoff under the owner's pause (#159): a sync hold speaks by itself only when the
// project is not paused, read from `<project>/.xenomoon/pause.json` at the moment of the push.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { maybeKickoffSyncHold } from "./first-boot.js";
import { SYNC_HOLD_FILE } from "../../lib/repo-sync.js";
import { clearPause, setPause } from "../features/tasks/pause.js";
import { installFeatures } from "../start/install-features.js";

installFeatures();

/** A project folder with a sync hold file. */
function heldProject() {
  const dir = mkdtempSync(path.join(tmpdir(), "first-boot-pause-"));
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(dir, SYNC_HOLD_FILE), JSON.stringify({ version: 1, entries: [] }));
  return dir;
}

/** @param {string} projectDir @param {{ paused?: () => boolean }} [over] @returns {number} */
function pushes(projectDir, over = {}) {
  let n = 0;
  maybeKickoffSyncHold(() => void (n += 1), { projectDir, frameworkDir: projectDir, ...over });
  return n;
}

test("a paused project (the pause file) gets no reconnect kickoff; after continue it does", () => {
  const dir = heldProject();
  setPause(dir, "2026-12-10T10:00:00Z");
  assert.equal(pushes(dir), 0);
  clearPause(dir);
  assert.equal(pushes(dir), 1);
});

test("the injected pause reader is asked at the push: paused → nothing, not paused → the kickoff", () => {
  const dir = heldProject();
  assert.equal(pushes(dir, { paused: () => true }), 0);
  assert.equal(pushes(dir, { paused: () => false }), 1);
});
