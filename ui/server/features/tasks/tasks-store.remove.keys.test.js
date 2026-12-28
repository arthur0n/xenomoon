// #296 fix round 1: in a multi-repo project a removed issue is one issue under both its names: a
// number-only flow `84` removed stays off when a call names it `x#84`, and the reverse; op
// "restart" finds it under either name. GAME_DIR is one temp workspace of repos x, y (owner acme,
// each with its own list), set before the dynamic import; no gh is run.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

const WS = realpathSync(testTempDir("xeno-remove-keys-"));
const NAMES = ["x", "y"];
const manifest = { version: 1, repos: NAMES.map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })) }; // prettier-ignore
for (const n of NAMES) mkdirSync(path.join(WS, n), { recursive: true });
mkdirSync(path.join(WS, ".xenomoon"));
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify(manifest));
process.env.GAME_DIR = WS;
const store = await import("./tasks-store.js");
const { YES, openRemoval } = await import("./tasks-store.remove.js");
const NOW = "2026-12-28T10:00:00.000Z";
/** A fake gh: every issue read is open. No real GitHub is reached. */
const DEPS = { gh: () => JSON.stringify({ state: "OPEN" }) };
/** One op of an agent through the store, with the fake gh. @param {Record<string, unknown>} op */
const apply = (op) => store.applyTaskOp(/** @type {any} */ (op), NOW, {}, DEPS);

/** A flow task of key `issue` at Screening. @param {string} issue @returns {Task} */
const flowTask = (issue) =>
  /** @type {Task} */ ({
    id: `t-${issue}`,
    title: `${issue.includes("#") ? issue : `#${issue}`} · Screening`,
    owner: "agent",
    status: "in_progress",
    kind: "flow",
    created: "now",
    flow: { issue, at: "screening", triage: 0, fix: 0, prFix: 0, v: 2 },
  });

/** Board with a flow of each key, removed by the owner's one Yes; the card id. @param {string[]} keys */
function removed(...keys) {
  store.writeTasks(keys.map(flowTask));
  const res = openRemoval(store.readTasks(), keys, { agent: "main", askedBy: "s1", now: NOW });
  if ("error" in res) throw new Error(res.error);
  store.writeTasks(res.list);
  const out = store.applyTaskOp({ op: "update", id: res.card, answer: YES }, NOW, { by: "owner" });
  assert.equal(out.removal?.outcome, "removed");
  return res.card;
}

/** The flow tasks on the board, by key. */
const flowKeys = () =>
  store
    .readTasks()
    .filter((t) => t.kind === "flow")
    .map((t) => t.flow?.issue);

beforeEach(() => {
  store.writeTasks([]);
});

test("a number-only flow removed stays off when a call names it x#84 or 84 with repo x", () => {
  const card = removed("84");
  for (const op of [{ issue: "x#84" }, { issue: 84, repo: "x" }]) {
    const res = apply({ op: "flow", ...op, _by: "dev" });
    assert.match(res.error ?? "", new RegExp(`was removed from the board by the owner \\(card ${card}\\)`), JSON.stringify(op)); // prettier-ignore
    assert.deepEqual(flowKeys(), []);
  }
});

test("restart finds a number-only removal under x#84 and clears it", () => {
  const card = removed("84");
  const res = apply({ op: "restart", issue: "x#84", _by: "main" });
  assert.equal(res.error, undefined, res.error);
  assert.deepEqual(flowKeys(), ["x#84"]);
  const rec = store.readTasks().find((t) => t.id === card)?.removal;
  assert.deepEqual(rec?.removed, []);
  assert.deepEqual(rec?.restarted, ["84"]);
});

test("the reverse: x#84 removed stays off under 84 (with repo x or bare), and restart 84 starts x#84", () => {
  const card = removed("x#84");
  const late = apply({ op: "flow", issue: 84, repo: "x", _by: "dev" });
  assert.match(late.error ?? "", new RegExp(`card ${card}`));
  const bare = apply({ op: "flow", issue: 84, _by: "dev" });
  assert.ok(bare.error);
  assert.deepEqual(flowKeys(), []);
  const res = apply({ op: "restart", issue: 84, _by: "main" });
  assert.equal(res.error, undefined, res.error);
  assert.deepEqual(flowKeys(), ["x#84"]);
  assert.deepEqual(store.readTasks().find((t) => t.id === card)?.removal?.removed, []);
});

test("another repo's issue of the same number is not the removed one", () => {
  removed("x#84");
  const res = apply({ op: "flow", issue: "y#84", _by: "dev" });
  assert.equal(res.error, undefined, res.error);
  assert.deepEqual(flowKeys(), ["y#84"]);
  assert.match(apply({ op: "restart", issue: "y#84", _by: "main" }).error ?? "", /was not removed/); // prettier-ignore
});

test("x#84 and y#84 both removed: restart 84 is refused; restart x#84 restarts x#84 only", () => {
  const card = removed("x#84", "y#84");
  const before = JSON.stringify(store.readTasks());
  const bare = apply({ op: "restart", issue: 84, _by: "main" });
  assert.match(bare.error ?? "", /#84 names 2 removed issues \(x#84, y#84\); nothing changed\. Send the one meant/); // prettier-ignore
  assert.equal(JSON.stringify(store.readTasks()), before);
  const res = apply({ op: "restart", issue: "x#84", _by: "main" });
  assert.equal(res.error, undefined, res.error);
  assert.deepEqual(flowKeys(), ["x#84"]);
  assert.deepEqual(store.readTasks().find((t) => t.id === card)?.removal?.removed, ["y#84"]);
  assert.match(apply({ op: "flow", issue: "y#84", _by: "dev" }).error ?? "", /y#84 was removed from the board by the owner/); // prettier-ignore
  assert.deepEqual(flowKeys(), ["x#84"]);
});
