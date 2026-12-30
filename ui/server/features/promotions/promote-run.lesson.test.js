// runApproved (#147): an approved lesson row is prepared again and published (publishLesson is
// always injected: no git, no gh); a skills row is the plugin move as before. GAME_DIR is a temp dir.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-run-lesson-");
process.env.GAME_DIR = scratch;
const { canApply, runApproved, LESSON_NO_FORCE } = await import("./promote-run.lesson.js");
const { addPromotion, decide, markPromoted, readPromotions } =
  await import("./promotions-store.js");
const { createRecord } = await import("../library/record-ops.js");
const { FRAMEWORK_DIR } = await import("../../core/config.js");

const PR = "https://github.com/owner/framework/pull/7";
createRecord(
  { root: path.join(scratch, "docs", "library"), domainRoot: null },
  {
    kind: "findings",
    slug: "backoff-cap",
    description: "retries back off and stop after a limit",
    by: "test",
    audience: "client",
    status: "stable",
    sections: { why: "a retry without a limit turns one slow call into a storm of calls" },
  },
);

/** File and approve one row; returns it. @param {string} kind @param {string} name */
function approved(kind, name) {
  const at = new Date().toISOString();
  const id = /** @type {string} */ (addPromotion({ kind, name }, at).at(-1)?.id);
  decide(id, "approved", at);
  return /** @type {import("../../../lib/types.js").Promotion} */ (
    readPromotions().find((p) => p.id === id)
  );
}

/** @typedef {import("./promote-lesson.publish.js").Published} Published */
/** @typedef {typeof import("./promote-lesson.publish.js").publishLesson} Publish */
/** A publish stub that records its calls. @param {...Published} answers */
function publisher(...answers) {
  /** @type {Parameters<Publish>[0][]} */
  const calls = [];
  /** @type {Publish} */
  const publish = (args) => {
    calls.push(args);
    return /** @type {Published} */ (answers.shift());
  };
  return { calls, publish };
}

test("a successful run: promoted with pr and lesson { relPath, source, packSha256 }, never the text; the project's terms go to publish", () => {
  const row = approved("library", "findings/backoff-cap");
  const { calls, publish } = publisher({ ok: true, url: PR, branch: "b", existing: false });
  const r = runApproved(row, scratch, {}, { publish });
  assert.equal(r.ok, true);
  assert.equal(r.pr, PR);
  assert.equal(calls[0]?.frameworkDir, FRAMEWORK_DIR);
  assert.equal(calls[0]?.domain, "webapp");
  const stored = readPromotions().find((p) => p.id === row.id);
  assert.equal(stored?.status, "promoted");
  assert.equal(stored?.pr, PR);
  const lesson = stored?.lesson;
  assert.ok(lesson);
  assert.deepEqual(Object.keys(lesson).sort(), ["packSha256", "relPath", "source"]);
  const text = String(calls[0]?.lesson.text);
  assert.equal(lesson.packSha256, createHash("sha256").update(text).digest("hex"));
  assert.ok(calls[0]?.project.denylist.includes(path.basename(scratch).toLowerCase()));
  assert.equal(lesson.relPath, "findings/backoff-cap.md");
  assert.equal(lesson.source.sha256.length, 64);
  assert.ok(stored && !("error" in stored));
  assert.ok(existsSync(lesson.source.file), "the project's copy stays");
});

test("a refused run stays approved with error; a retry that succeeds clears it", () => {
  const row = approved("library", "findings/backoff-cap");
  const { publish } = publisher(
    { ok: false, refusal: "push failed" },
    { ok: true, url: PR, branch: "b", existing: true },
  );
  const r = runApproved(row, scratch, {}, { publish });
  assert.deepEqual([r.ok, r.msg], [false, "push failed"]);
  const failed = readPromotions().find((p) => p.id === row.id);
  assert.deepEqual([failed?.status, failed?.error], ["approved", "push failed"]);
  assert.equal(runApproved(row, scratch, {}, { publish }).ok, true);
  const done = readPromotions().find((p) => p.id === row.id);
  assert.deepEqual([done?.status, done?.error, done?.pr], ["promoted", undefined, PR]);
});

test("the run prepares again: a record gone since the request is refused before any publish", () => {
  const row = approved("library", "decisions/never-written");
  const { calls, publish } = publisher();
  const r = runApproved(row, scratch, { force: true }, { publish });
  assert.equal(r.ok, false);
  assert.match(r.msg, /was not found/);
  assert.ok(r.msg.endsWith(`(${LESSON_NO_FORCE})`), "--force says it does nothing for a lesson");
  assert.equal(calls.length, 0);
  assert.match(String(readPromotions().find((p) => p.id === row.id)?.error), /was not found/);
});

// The skills/agents/tools run itself is promoteOne, unchanged and covered by promote-run.test.js; run
// through runApproved it would heal the real plugin's scaffolds, so only its store mark is shown here.
test("a plugin move is marked as before: promoted adds no lesson fields", () => {
  const row = approved("skills", "neat-run");
  const moved = markPromoted(row.id, "t1").find((p) => p.id === row.id);
  assert.deepEqual(moved, { ...row, status: "promoted", at: "t1" });
});

test("canApply, the health check's rule: an approved lesson whose record prepares can be applied; a missing record, a gone source or a name that is not plain cannot", () => {
  assert.equal(canApply({ kind: "library", name: "findings/backoff-cap" }, scratch), true);
  assert.equal(canApply({ kind: "library", name: "decisions/never-written" }, scratch), false);
  assert.equal(canApply({ kind: "skills", name: "neat-run" }, scratch), false);
  assert.equal(canApply({ kind: "skills", name: "../x" }, scratch), false);
  mkdirSync(path.join(scratch, ".claude", "skills", "neat-run"), { recursive: true });
  assert.equal(canApply({ kind: "skills", name: "neat-run" }, scratch), true);
});

test("canApply: a lesson record that cannot be read (a folder) cannot be applied, and nothing throws", () => {
  mkdirSync(path.join(scratch, "docs", "library", "findings", "a-folder.md"), { recursive: true });
  assert.equal(canApply({ kind: "library", name: "findings/a-folder" }, scratch), false);
});
