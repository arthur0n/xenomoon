import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { maybeKickoffSyncHold, needsSetup, startSetup, syncHoldKickoff } from "./first-boot.js";
import { readProjectSettings, writeProjectSettings } from "../../lib/project-settings.js";
import { SYNC_HOLD_FILE, readSyncHold } from "../../lib/repo-sync.js";
import { installFeatures } from "../start/install-features.js";
import { features } from "./feature-port.js";
import { tempGitRepo } from "./test-git-repo.js";

installFeatures();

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

/** The texts a connect pushes by itself (the sync hold only). @param {string} projectDir */
function kick(projectDir) {
  /** @type {string[]} */
  const texts = [];
  // The project folder is no git repo: no release notes.
  maybeKickoffSyncHold((m) => texts.push(textOf(m)), { projectDir, frameworkDir: projectDir });
  return { texts };
}

/** @param {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} m */
const textOf = (m) => /** @type {Array<{ text: string }>} */ (m.message.content)[0]?.text ?? "";

test("a hold file makes the first message list each entry on its own line and ask the owner's go; no hold file, no message", () => {
  const held = kick(project(JSON.stringify({ version: 1, entries: ENTRIES })));
  assert.equal(held.texts.length, 1);
  const [t = ""] = held.texts;
  const lines = t.split("\n");
  assert.ok(lines.includes("sync hold: alpha main — ahead (2 ahead, 0 behind origin/main)"));
  assert.ok(lines.includes("sync hold: alpha — fetch-failed (git fetch origin: denied)"));
  assert.match(t, /ask them to say go/);
  assert.doesNotMatch(t, /First boot/);
  // Pair: the same project without the hold file gets no message.
  assert.deepEqual(kick(project(null)), { texts: [] });
});

test("a connect does not start the setup of a project that needs it; a sync hold still speaks by itself, alone", () => {
  const dir = project(null);
  writeFileSync(path.join(dir, "CLAUDE.md"), "# p\n");
  assert.equal(needsSetup({ projectDir: dir }), true);
  assert.deepEqual(kick(dir).texts, []);
  assert.equal(needsSetup({ projectDir: dir }), true); // the connect did not use the setup up
  const held = project(JSON.stringify({ version: 1, entries: ENTRIES }));
  writeFileSync(path.join(held, "CLAUDE.md"), "# p\n");
  const r = kick(held);
  assert.equal(r.texts.length, 1);
  assert.match(r.texts[0] ?? "", /\[Sync hold\]/);
  assert.doesNotMatch(r.texts[0] ?? "", /First boot/);
});

test("needsSetup: true for a not-onboarded project with a CLAUDE.md or a .claude folder; false when onboarded or with neither", () => {
  const md = project(null);
  writeFileSync(path.join(md, "CLAUDE.md"), "# p\n");
  const dot = project(null);
  mkdirSync(path.join(dot, ".claude"));
  assert.equal(needsSetup({ projectDir: md }), true);
  assert.equal(needsSetup({ projectDir: dot }), true);
  assert.equal(needsSetup({ projectDir: project(null) }), false);
  assert.equal(needsSetup({ projectDir: md, onboarded: () => true }), false);
  // The flag on disk is what "onboarded" reads by default.
  writeProjectSettings(dot, { onboarded: true });
  assert.equal(needsSetup({ projectDir: dot }), false);
});

test("startSetup pushes the onboarding turn once and marks the project; a second start does nothing", () => {
  const dir = project(null);
  writeFileSync(path.join(dir, "CLAUDE.md"), "# p\n");
  /** @type {string[]} */
  const texts = [];
  const push = (/** @type {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} */ m) =>
    texts.push(textOf(m));
  assert.equal(startSetup(push, { projectDir: dir }), true);
  assert.equal(texts.length, 1);
  assert.match(texts[0] ?? "", /^\[First boot\][\s\S]*project-onboarding/);
  assert.equal(readProjectSettings(dir).onboarded, true); // the durable once-marker
  assert.equal(startSetup(push, { projectDir: dir }), false);
  assert.equal(texts.length, 1);
  assert.equal(needsSetup({ projectDir: dir }), false);
});

test("startSetup starts once per process even when the onboarded flag could not be written", () => {
  const dir = project(null);
  writeFileSync(path.join(dir, "CLAUDE.md"), "# p\n");
  let pushes = 0;
  const deps = { projectDir: dir, onboarded: () => false, mark: () => {} };
  assert.equal(
    startSetup(() => pushes++, deps),
    true,
  );
  assert.equal(
    startSetup(() => pushes++, deps),
    false,
  );
  assert.equal(pushes, 1);
  assert.equal(needsSetup(deps), false);
});

test("a hold file that cannot be parsed still holds and is still shown", () => {
  const r = kick(project("{not json"));
  assert.equal(r.texts.length, 1);
  assert.match(r.texts[0] ?? "", /could not be read/);
});

test("the clear command the message gives removes the hold file (the owner's go)", () => {
  const dir = project(JSON.stringify({ version: 1, entries: ENTRIES }));
  const [text = ""] = kick(dir).texts;
  const cmd = text.split("\n").at(-1) ?? "";
  assert.match(cmd, /^node --input-type=module/);
  assert.notEqual(readSyncHold(dir), null);
  execSync(cmd, { stdio: "pipe" });
  assert.equal(readSyncHold(dir), null);
  // After the go the next session start has nothing to show.
  assert.deepEqual(kick(dir).texts, []);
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

/** A project with a continue note no live session read (#168), and the sync hold when `hold`.
 * @param {string | null} hold */
function noted(hold) {
  const dir = project(hold);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  const note = path.join(dir, ".xenomoon", "continue-note.json");
  writeFileSync(note, JSON.stringify({ id: "n1", at: "2026-12-13T10:00:00Z" }));
  return { dir, note };
}

/** The first turns of a start, as the session's query reads them. @param {string} dir */
async function start(dir) {
  /** @type {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage[]} */
  const pushed = [];
  maybeKickoffSyncHold((m) => void pushed.push(m), { projectDir: dir, frameworkDir: dir });
  async function* inbox() {
    yield* pushed;
  }
  /** @type {string[]} */
  const texts = [];
  for await (const m of features().tasks.readContinueTurns(inbox())) texts.push(textOf(m));
  return texts;
}

test("no live session read the continue: the next start sends ONE turn with the continue text and removes the note", async () => {
  const { dir, note } = noted(null);
  try {
    const texts = await start(dir);
    assert.equal(texts.length, 1);
    assert.match(
      texts[0] ?? "",
      /^\[Continue\] The owner's pause is over\. If you were waiting, go ahead\./,
    );
    assert.equal(existsSync(note), false);
    assert.deepEqual(await start(dir), []); // sent once
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The framework's release notes at session start (#183): a framework repo with commits f1..f3; a
// project whose seen commit is f1 has two unseen titles.
const fw = tempGitRepo("first-boot-fw-");
after(() => {
  fw.remove();
});
fw.commits(["f1", "f2", "f3"]);
const [F1 = ""] = fw.git(["rev-list", "--reverse", "HEAD"]).split("\n");
const F3 = fw.git(["rev-parse", "HEAD"]);
const NOTES = "[Framework update] The framework changed since this project last saw it. Its new commits, newest first:\n- f3\n- f2"; // prettier-ignore

/** @param {string} dir */
const seenFile = (dir) => path.join(dir, ".xenomoon", "framework-seen.json");
/** The saved seen commit, or null with no file. @param {string} dir @returns {unknown} */
function seenOf(dir) {
  if (!existsSync(seenFile(dir))) return null;
  const raw = /** @type {unknown} */ (JSON.parse(readFileSync(seenFile(dir), "utf8")));
  return /** @type {{ commit: unknown }} */ (raw).commit;
}

/** A project (the sync hold when `hold`) whose seen framework commit is f1. @param {string | null} hold */
function behind(hold) {
  const dir = project(hold);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(seenFile(dir), JSON.stringify({ commit: F1 }));
  return dir;
}

/** The texts one session start pushes, and the seen commit at each push.
 * @param {string} projectDir @param {{ paused?: () => boolean }} [deps] */
function startWithNotes(projectDir, deps = {}) {
  /** @type {string[]} */
  const texts = [];
  /** @type {unknown[]} */
  const seenAtPush = [];
  const push = (/** @type {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} */ m) => {
    seenAtPush.push(seenOf(projectDir));
    texts.push(textOf(m));
  };
  maybeKickoffSyncHold(push, { projectDir, frameworkDir: fw.dir, ...deps });
  return { texts, seenAtPush };
}

test("unseen framework commits: the first turn carries their titles, alone or after the sync hold text", () => {
  const alone = behind(null);
  assert.deepEqual(startWithNotes(alone).texts, [NOTES]);
  const held = behind(JSON.stringify({ version: 1, entries: ENTRIES }));
  const [t = "", ...rest] = startWithNotes(held).texts;
  assert.deepEqual(rest, []);
  assert.match(t, /^\[Sync hold\][\s\S]*ask them to say go[\s\S]*\n\n/);
  assert.ok(t.endsWith(`\n\n${NOTES}`));
});

test("the notes are marked seen only after the turn is pushed: a second start has none; a paused project writes no seen file", () => {
  const dir = behind(null);
  const first = startWithNotes(dir);
  assert.deepEqual(first.seenAtPush, [F1], "still unseen while the turn is pushed");
  assert.equal(seenOf(dir), F3);
  assert.deepEqual(startWithNotes(dir).texts, []);
  // Paused: nothing pushed, so nothing marked seen (no seen file at all, and no ORIG_HEAD).
  const paused = project(null);
  assert.deepEqual(startWithNotes(paused, { paused: () => true }).texts, []);
  assert.equal(existsSync(seenFile(paused)), false);
});

test("a set-up project with an empty list and no answer gets the paid-commands line; answered, a list set, needing setup or no policy block: none (#259)", () => {
  /** @param {Record<string, unknown> | null} settings @param {boolean} [claude] a CLAUDE.md */
  const kickWith = (settings, claude = false) => {
    const dir = project(null);
    if (settings) writeProjectSettings(dir, settings);
    if (claude) writeFileSync(path.join(dir, "CLAUDE.md"), "# p\n");
    return kick(dir).texts;
  };
  const [line = "", ...rest] = kickWith({ onboarded: true, policy: { spendPatterns: [] } }, true);
  assert.deepEqual(rest, []);
  assert.match(line, /^\[Paid commands\][\s\S]*kind "spend"/);
  assert.deepEqual(kickWith({ onboarded: true, policy: { spendPatterns: [], spendPatternsAnswered: "2026-12-25" } }), []); // prettier-ignore
  assert.deepEqual(kickWith({ onboarded: true, policy: { spendPatterns: ["gen-assets"] } }), []);
  assert.deepEqual(kickWith({ onboarded: false, policy: { spendPatterns: [] } }, true), []); // needs setup
  assert.deepEqual(kickWith(null), []);
});

test("a start with a sync hold and a continue note sends one turn carrying both texts", async () => {
  const { dir } = noted(JSON.stringify({ version: 1, entries: ENTRIES }));
  try {
    const texts = await start(dir);
    assert.equal(texts.length, 1);
    assert.match(texts[0] ?? "", /^\[Continue\][\s\S]*\n\n\[Sync hold\][\s\S]*ask them to say go/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
