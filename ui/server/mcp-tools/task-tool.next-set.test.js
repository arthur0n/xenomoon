// Op "next" with no issue on a tagged objective (issue #129 R2): one guidance line per issue of
// the tag, in tag order; the objective summary carries the same lines. GAME_DIR is a temp dir.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-tasktool-nextset-"));
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { makeTool, textOf, args } = await import("./task-tool-test-support.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** An open objective tagged `shape`/`limit` over `issues`. @param {string} shape @param {number} limit @param {object[]} issues */
const aim = (shape, limit, issues) => ({
  id: "t1",
  kind: "objective",
  owner: "user",
  status: "in_progress",
  title: "close the set",
  created: "now",
  tag: { shape, limit, issues },
});

/** An open flow task of `issue` at `at`. @param {number} issue @param {string} at */
const flow = (issue, at) => ({
  id: `f${issue}`,
  kind: "flow",
  owner: "agent",
  status: "in_progress",
  title: `#${issue} · ${at}`,
  flow: { issue: String(issue), at, triage: 0, fix: 0 },
  created: "now",
});

/** Write a board by hand. @param {object[]} list */
function seed(list) {
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify(list));
}

/** Op "next" with no issue through the tool: its whole reply. @returns {Promise<string>} */
const nextReply = async () => textOf(await makeTool().t.handler(args({ op: "next" }), {}));

/** The issue lines under the OBJECTIVE line of op "next"'s reply. @returns {Promise<string[]>} */
async function nextLines() {
  const all = (await nextReply()).split("\n");
  const from = all.findIndex((l) => l.startsWith("OBJECTIVE: "));
  return all.slice(from + 1).filter((l) => l.startsWith("#"));
}

// #244: serial lets what runs go on, and nothing new starts beside it.
test("set: marks read done and dropped; serial lets the started issue move, the first one with none started", async () => {
  const issues = [
    { issue: 1, mark: "done" },
    { issue: 2, mark: "dropped" },
    { issue: 3 },
    { issue: 4 },
  ];
  seed([aim("serial", 3, issues), flow(4, "triage")]);
  const lines = await nextLines();
  assert.deepEqual(lines.slice(0, 3), ["#1 done", "#2 dropped", "#3 waits: serial, behind #4"]);
  assert.match(lines[3] ?? "", /^#4 is at Triage/);
  seed([aim("serial", 3, issues)]);
  const none = await nextLines();
  assert.deepEqual(none.slice(2), ['#3 start: {op:"flow", issue:3, to:"screening"}', "#4 waits: serial, behind #3"]); // prettier-ignore
});

test("set: parallel lets the first `limit` issues move; the rest are over the guideline", async () => {
  seed([aim("parallel", 2, [{ issue: 1 }, { issue: 2 }, { issue: 3 }])]);
  const lines = await nextLines();
  assert.match(lines[1] ?? "", /^#2 start:/);
  assert.equal(lines[2], "#3 over the guideline of 2 (guidance only, nothing is blocked)");
});

test("set: parallel counts a started issue as moving, before the not-started ones", async () => {
  seed([aim("parallel", 1, [{ issue: 1 }, { issue: 2 }]), flow(2, "triage")]);
  const lines = await nextLines();
  assert.match(lines[0] ?? "", /^#1 over the guideline of 1/);
  assert.match(lines[1] ?? "", /^#2 is at Triage/);
});

test("set: the start counts the places of the whole board, not only the tag's issues (#244)", async () => {
  const tag = aim("parallel", 2, [{ issue: 1 }, { issue: 2 }]);
  seed([tag, flow(1, "direction"), flow(99, "review")]);
  const full = await nextLines();
  assert.equal(full.filter((l) => l.startsWith("#2 start:")).length, 0);
  assert.equal(full[1], "#2 over the guideline of 2 (guidance only, nothing is blocked)");
  // Pair: #99 only waits, so it takes no place and #2 may start.
  seed([tag, flow(1, "direction"), flow(99, "waiting-proof")]);
  assert.match((await nextLines())[1] ?? "", /^#2 start:/);
});

test("set: two issues at an owner stop: the first in tag order asks, the other waits behind it", async () => {
  seed([aim("parallel", 3, [{ issue: 1 }, { issue: 2 }]), flow(2, "design"), flow(1, "direction")]);
  assert.deepEqual(await nextLines(), [
    "#1 needs your answer now (Direction)",
    "#2 waits behind #1 for the owner's answer",
  ]);
});

test("set: the first at Commit holds the turn; one about to enter Commit waits behind it", async () => {
  seed([aim("parallel", 3, [{ issue: 1 }, { issue: 2 }]), flow(1, "publish"), flow(2, "review")]);
  const lines = await nextLines();
  assert.match(lines[0] ?? "", /^#1 is at Publish/);
  assert.equal(lines[1], "#2 waits behind #1 for Commit/Publish; update from main before its turn");
});

test("set: with no issue holding the turn, an issue at Review reads its own flow line", async () => {
  seed([aim("parallel", 3, [{ issue: 1 }]), flow(1, "review")]);
  assert.match((await nextLines())[0] ?? "", /^#1 is at Review .*Next: fix/);
});

test("set: no tag, op next with no issue answers as before (refused: no issue number)", () => {
  const { tag: _drop, ...untagged } = aim("parallel", 3, []);
  seed([untagged]);
  assert.match(
    String(store.applyTaskOp({ op: "next" }, "now").error),
    /^op "next" refused: issue "undefined" is not a number/,
  );
});

test("set: op next with an issue still reads that one issue on a tagged objective", () => {
  seed([aim("serial", 3, [{ issue: 1 }, { issue: 2 }]), flow(2, "triage")]);
  assert.match(String(store.applyTaskOp({ op: "next", issue: 2 }, "now").info), /^#2 is at Triage/);
});

test("set: every tasks-tool result lists the tag's lines under the OBJECTIVE line", async () => {
  seed([aim("serial", 3, [{ issue: 1 }, { issue: 2 }])]);
  const { t } = makeTool();
  const out = textOf(await t.handler(args({ op: "add", title: "x", _by: "main" }), {}));
  assert.match(
    out,
    /^OBJECTIVE: close the set\n#1 start: \{op:"flow", issue:1, to:"screening"\}\n#2 waits: serial, behind #1\n/,
  );
});

test("set: op next with no issue prints each issue's line once, under OBJECTIVE", async () => {
  seed([aim("serial", 3, [{ issue: 1 }, { issue: 2 }])]);
  const out = await nextReply();
  assert.equal(out.split("#1 start:").length - 1, 1);
  assert.equal(out.split("#2 waits: serial, behind #1").length - 1, 1);
  assert.match(out, /\nOBJECTIVE: close the set\n#1 start:/);
});
