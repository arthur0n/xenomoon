// The turn-end nudge and a refused push the agent runs again itself (#177): try 1 is agent work
// and is nudged; a stopped push or another blocked record is the owner's and is not; a new first
// refusal after a passed push re-arms the nudge (design case f).
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { turnEndNudge, nudgeText } = await import("./turn-end.js");
const { installFeatures } = await import("../start/install-features.js");

installFeatures();

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("../../lib/types.js").BlockedRecord} BlockedRecord */

/** A push refusal record. @param {string} code @param {number | undefined} tries @param {string} [head] @param {string} [at]
 * @returns {BlockedRecord} */
const record = (code, tries, head = "abc", at = "2026-12-16T00:00:00.000Z") => ({
  key: `${head}:${code}`,
  code,
  text: "push refused: remote rejected.",
  part: "push",
  at,
  ...(tries != null ? { tries } : {}),
});
/** Issue 84 at Publish, with `blocked` when given. @param {BlockedRecord} [blocked] @returns {Task} */
const publishing = (blocked) => ({
  id: "t1",
  title: "#84 · publish",
  owner: "agent",
  status: "in_progress",
  kind: "flow",
  flow: { issue: "84", at: "publish", triage: 0, fix: 0, ...(blocked ? { blocked } : {}) },
  created: "",
});
/** @param {Task[]} tasks @param {Map<string, string>} [nudged] */
const decide = (tasks, nudged) =>
  turnEndNudge({ tasks, pendingCards: 0, runningAgents: 0, ended: "done", nudged });

test("a refused push at try 1 (tries missing or 1) is agent work: the turn end nudges it", () => {
  assert.equal(decide([publishing(record("push-refused", undefined))])?.nudge, nudgeText("84"));
  assert.equal(decide([publishing(record("push-unread", 1))])?.nudge, nudgeText("84"));
});

test("a stopped push (try 2), push-owner or another blocked record waits on the owner: no nudge", () => {
  assert.equal(decide([publishing(record("push-refused", 2))]), null);
  assert.equal(decide([publishing(record("push-owner", undefined))]), null);
  assert.equal(decide([publishing(record("merge-refused", undefined))]), null);
});

test("case f: push ok, pause, a new first failure is nudged again; the same record is not", () => {
  const nudged = new Map();
  const first = decide([publishing(record("push-refused", 1))], nudged);
  assert.ok(first);
  nudged.set(first.issue, first.key);
  assert.equal(decide([publishing(record("push-refused", 1))], nudged), null);
  // the push passed (record cleared), and was nudged in that state too
  const clean = decide([publishing()], nudged);
  assert.ok(clean);
  nudged.set(clean.issue, clean.key);
  // a new commit's first failure, later
  const again = record("push-refused", 1, "def", "2026-12-16T01:00:00.000Z");
  assert.equal(decide([publishing(again)], nudged)?.nudge, nudgeText("84"));
});

test("case f without the clean turn: the same head refused again later at try 1 re-arms (its time)", () => {
  const nudged = new Map();
  const first = decide([publishing(record("push-refused", 1))], nudged);
  assert.ok(first);
  nudged.set(first.issue, first.key);
  const later = record("push-refused", 1, "abc", "2026-12-16T02:00:00.000Z");
  assert.equal(decide([publishing(later)], nudged)?.nudge, nudgeText("84"));
});
