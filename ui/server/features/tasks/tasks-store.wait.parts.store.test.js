// #345 slice 7: the parts card through the real store over a temp project: it shows both options
// with their up and down; each pick goes back to Publish with its answer for that commit, which a
// later step drops.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(testTempDir("xeno-wait-parts-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { withWaitCard } = await import("./tasks-store.wait.js");
const { PARTS_NO_TO, partsAnswer } = await import("./tasks-store.wait.parts.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./tasks-store.wait.parts.js").PartsFlow} PartsFlow */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-31T00:00:00.000Z";
const C1 = "1".repeat(40);

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
});

/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(readFileSync(tasksFile, "utf8")));
  return /** @type {Task[]} */ (parsed);
};
/** @returns {PartsFlow} */
const state = () => /** @type {PartsFlow} */ (board().find((t) => t.kind === "flow")?.flow);

/** #84 waits for the owner from Publish with the parts card open (61 parts of commit C1). */
function seed() {
  mkdirSync(dir, { recursive: true });
  const task = { id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW }; // prettier-ignore
  const flow = { issue: "84", at: "waiting-owner", from: "publish", triage: 0, fix: 0, partsAsk: { parts: 61, commit: C1 } }; // prettier-ignore
  const opened = withWaitCard(/** @type {Task[]} */ ([{ ...task, flow }]), 84, NOW, "agent");
  assert.ok(opened.card, opened.refusal);
  writeFileSync(tasksFile, `${JSON.stringify(opened.list, null, 2)}\n`);
}

/** The owner's answer on the card. @param {string} text */
function says(text) {
  const c = store.openWaitCard(board(), 84);
  assert.ok(c);
  return store.applyTaskOp({ op: "update", id: c.id, answer: text }, NOW, { by: "owner" });
}

test("the parts card shows N parts, the commit and both options with their up and down", () => {
  seed();
  const c = store.openWaitCard(board(), 84);
  assert.ok(c);
  assert.equal(c.title, "#84: review all 61 parts?");
  assert.match(c.findings ?? "", new RegExp(`Parts to review: 61 .*\\nCommit: ${C1}`));
  const opts = (c.options ?? []).map((o) => (typeof o === "string" ? { label: o, upside: "", downside: "" } : o)); // prettier-ignore
  assert.deepEqual(
    opts.map((o) => o.label),
    ["Review all 61 parts", "Do not review now"],
  );
  assert.match(`${opts[0]?.upside} ${opts[0]?.downside}`, /the push can go on.* hours .* plan/);
  assert.match(`${opts[1]?.upside} ${opts[1]?.downside}`, /no plan use.* Nothing is pushed/);
});

test("Review all: back to Publish with the yes for that commit; a later step drops it", () => {
  seed();
  assert.equal(says("Review all 61 parts").error, undefined);
  assert.equal(state().at, "publish");
  assert.equal(partsAnswer(board(), 84, C1), "yes");
  assert.equal(partsAnswer(board(), 84, "2".repeat(40)), "not asked");
  assert.equal(store.applyTaskOp({ op: "flow", issue: 84, to: "waiting-owner", why: "The owner must choose." }, NOW).error, undefined); // prettier-ignore
  assert.equal(state().partsAsk, undefined);
});

test("Do not review now: back at Publish with the answer no; the publish side's move to Ready, not published drops it", () => {
  seed();
  assert.equal(says("Do not review now").error, undefined);
  assert.equal(state().at, "publish");
  assert.equal(partsAnswer(board(), 84, C1), "no");
  assert.equal(store.applyTaskOp({ op: "flow", issue: 84, to: PARTS_NO_TO, why: "Not reviewed now." }, NOW).error, undefined); // prettier-ignore
  assert.equal(state().at, PARTS_NO_TO);
  assert.equal(state().partsAsk, undefined);
});

test("the publish tool's move to the wait with `_parts` opens the parts card in the same write (#345)", () => {
  mkdirSync(dir, { recursive: true });
  const task = { id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: { issue: "84", at: "publish", triage: 0, fix: 0 } }; // prettier-ignore
  writeFileSync(tasksFile, `${JSON.stringify([task], null, 2)}\n`);
  const r = store.applyTaskOp({ op: "flow", issue: "84", to: "waiting-owner", _parts: { parts: 61, commit: C1 }, _by: "publish" }, NOW); // prettier-ignore
  assert.equal(r.error, undefined, r.error);
  assert.deepEqual(state().partsAsk, { parts: 61, commit: C1 });
  assert.equal(store.openWaitCard(board(), 84)?.title, "#84: review all 61 parts?");
});
