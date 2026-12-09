import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { maybeKickoffOnboarding, syncHoldKickoff } from "./first-boot.js";
import { SYNC_HOLD_FILE, readSyncHold } from "../../lib/repo-sync.js";

const ENTRIES = [
  { repo: "alpha", branch: "main", state: "ahead", detail: "2 ahead, 0 behind origin/main" },
  { repo: "alpha", branch: "", state: "fetch-failed", detail: "git fetch origin: denied" },
];

/** A project folder, with the hold file when `hold` is given. @param {string | null} hold */
function project(hold) {
  const dir = mkdtempSync(path.join(tmpdir(), "first-boot-"));
  if (hold != null) {
    mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
    writeFileSync(path.join(dir, SYNC_HOLD_FILE), hold);
  }
  return dir;
}

/** The texts the kickoff pushes and how often it marked onboarded.
 * @param {string} projectDir @param {boolean} onboarded */
function kick(projectDir, onboarded) {
  /** @type {string[]} */
  const texts = [];
  let marks = 0;
  maybeKickoffOnboarding(
    (m) => {
      const c = /** @type {Array<{ text: string }>} */ (m.message.content);
      texts.push(c[0]?.text ?? "");
    },
    { projectDir, onboarded: () => onboarded, mark: () => marks++ },
  );
  return { texts, marks };
}

test("after onboarding ran, a hold file makes the first message list each entry on its own line and ask the owner's go; no hold file, no message", () => {
  const held = kick(project(JSON.stringify({ version: 1, entries: ENTRIES })), true);
  assert.equal(held.texts.length, 1);
  const [t = ""] = held.texts;
  const lines = t.split("\n");
  assert.ok(lines.includes("sync hold: alpha main — ahead (2 ahead, 0 behind origin/main)"));
  assert.ok(lines.includes("sync hold: alpha — fetch-failed (git fetch origin: denied)"));
  assert.match(t, /ask them to say go/);
  assert.doesNotMatch(t, /First boot/);
  assert.equal(held.marks, 0);
  // Pair: the same onboarded project without the hold file gets no message.
  assert.deepEqual(kick(project(null), true), { texts: [], marks: 0 });
});

test("on a first boot the one message carries the hold and the onboarding kickoff, and onboarding is marked once", () => {
  const dir = project(JSON.stringify({ version: 1, entries: ENTRIES }));
  writeFileSync(path.join(dir, "CLAUDE.md"), "# p\n");
  const r = kick(dir, false);
  assert.equal(r.texts.length, 1);
  assert.match(r.texts[0] ?? "", /\[Sync hold\][\s\S]*\[First boot\]/);
  assert.equal(r.marks, 1);
});

test("a hold file that cannot be parsed still holds and is still shown", () => {
  const r = kick(project("{not json"), true);
  assert.equal(r.texts.length, 1);
  assert.match(r.texts[0] ?? "", /could not be read/);
});

test("the clear command the message gives removes the hold file (the owner's go)", () => {
  const dir = project(JSON.stringify({ version: 1, entries: ENTRIES }));
  const [text = ""] = kick(dir, true).texts;
  const cmd = text.split("\n").at(-1) ?? "";
  assert.match(cmd, /^node --input-type=module/);
  assert.notEqual(readSyncHold(dir), null);
  execSync(cmd, { stdio: "pipe" });
  assert.equal(readSyncHold(dir), null);
  // After the go the next session start has nothing to show.
  assert.deepEqual(kick(dir, true).texts, []);
});

test("the clear command runs as printed when the project and framework paths hold an apostrophe and a space", () => {
  const root = mkdtempSync(path.join(tmpdir(), "first-boot-q-"));
  const dir = path.join(root, "o'brien proj");
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(dir, SYNC_HOLD_FILE), JSON.stringify({ version: 1, entries: ENTRIES }));
  // A framework folder whose path has the same marks: its ui/ is this repo's ui/.
  const fw = path.join(root, "it's fw");
  mkdirSync(fw);
  symlinkSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", ".."),
    path.join(fw, "ui"),
  );
  const cmd = (syncHoldKickoff(dir, fw) ?? "").split("\n").at(-1) ?? "";
  assert.match(cmd, /^node --input-type=module/);
  // The module is named by a file URL, not a bare path.
  assert.match(cmd, / 'file:\/\/.*repo-sync\.js' /);
  assert.notEqual(readSyncHold(dir), null);
  execFileSync("sh", ["-c", cmd], { stdio: "pipe" });
  assert.equal(readSyncHold(dir), null);
});
