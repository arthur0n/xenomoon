// #244: the question "Add more work to the queue?" (moreWorkLine) and the one rule that counts
// the places (placesTaken, and the start of tagged issues in objectiveLines).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { testTempDir } from "../../../lib/test-temp-dir.js";

process.env.GAME_DIR = realpathSync(testTempDir("xeno-more-work-"));
const { DEFAULT_PLACES, MORE_WORK_FORM, forgetAsked, moreWorkLine, placesTaken } =
  await import("./more-work.js");
const { formRefusal } = await import("../../mcp-tools/form-tool.js");
const { assertTradeOffs } = await import("./question-test-support.js");
const { objectiveLines } = await import("./flow-objective.js");

/** @typedef {import("../../../lib/types.js").Task} Task */

const NOW = "2026-12-24T10:00:00.000Z";

/** An open flow task of `issue` at `at`. @param {number | string} issue @param {string} at @returns {Task} */
const flow = (issue, at) =>
  /** @type {Task} */ (
    /** @type {unknown} */ ({ id: `f${issue}`, kind: "flow", owner: "agent", status: "in_progress", title: `#${issue} · ${at}`, flow: { issue: String(issue), at, triage: 0, fix: 0 }, created: NOW }) // prettier-ignore
  );

/** An open objective tagged `shape`/`limit` over `issues`. @param {string} shape @param {number} limit
 * @param {{ issue: number | string, mark?: string }[]} issues @returns {Task} */
const aim = (shape, limit, issues) =>
  /** @type {Task} */ (
    /** @type {unknown} */ ({ id: "obj", kind: "objective", owner: "user", status: "in_progress", title: "set", created: NOW, tag: { shape, limit, issues } }) // prettier-ignore
  );

/** moreWorkLine for issue 84 with these overrides. @param {Partial<Parameters<typeof moreWorkLine>[0]>} o */
const line = (o) =>
  moreWorkLine({ op: "flow", issue: 84, list: [flow(84, "direction")], key: "chat-a", now: NOW, paused: false, buildOutside: false, ...o }); // prettier-ignore

beforeEach(() => {
  forgetAsked();
});

test("the line comes with room and an interview next (Direction or Design), and names the form", () => {
  const out = String(line({}));
  assert.match(out, /^MORE WORK: 2 of 3 places are free/);
  assert.match(out, /mcp__ui__form \{issue:84, .*title:"Add more work to the queue\?"/);
  for (const pick of [
    "No",
    "One after the other",
    "Up to 2 at once",
    "Up to 3 at once",
    "Up to 5 at once",
  ])
    assert.match(out, new RegExp(`label:"${pick}"`));
  forgetAsked();
  assert.match(String(line({ op: "next", list: [flow(84, "design")] })), /^MORE WORK:/);
});

test("no line at a step with no interview, or for an op on no issue", () => {
  assert.equal(line({ list: [flow(84, "triage")] }), null);
  assert.equal(line({ op: "add" }), null);
  assert.equal(line({ issue: undefined }), null);
  // Pair: the same call at Direction.
  assert.match(String(line({})), /^MORE WORK:/);
});

test("no line while the owner paused the work", () => {
  assert.equal(line({ paused: true }), null);
  assert.match(String(line({ paused: false })), /^MORE WORK:/);
});

test("no line when the open objective runs its issues one after the other", () => {
  const serial = [aim("serial", 3, [{ issue: 84 }]), flow(84, "direction")];
  assert.equal(line({ list: serial }), null);
  const parallel = [aim("parallel", 3, [{ issue: 84 }]), flow(84, "direction")];
  assert.match(String(line({ list: parallel })), /^MORE WORK:/);
});

test("no line while the parallel list still has an issue that can start", () => {
  const waiting = [aim("parallel", 3, [{ issue: 84 }, { issue: 85 }]), flow(84, "direction")];
  assert.equal(line({ list: waiting }), null);
  // Pair: #85 marked done, or started, leaves nothing to start: the line comes.
  const done = [aim("parallel", 3, [{ issue: 84 }, { issue: 85, mark: "done" }]), flow(84, "direction")]; // prettier-ignore
  assert.match(String(line({ list: done })), /^MORE WORK: 2 of 3 /);
  forgetAsked();
  assert.match(String(line({ list: [...waiting, flow(85, "triage")] })), /^MORE WORK: 1 of 3 /);
});

test("#319: no line while a bug's issue waits for its one short form (Triage or Direction)", () => {
  /** @param {number} issue @param {string} at @returns {Task} */
  const bug = (issue, at) => {
    const t = flow(issue, at);
    return /** @type {Task} */ ({ ...t, flow: { ...t.flow, route: "bug", request: "two bugs" } });
  };
  // The proof's board: #1's cause found (Direction), #2 still at Triage, then at Direction.
  assert.equal(line({ issue: 1, list: [bug(1, "direction"), bug(2, "triage")] }), null);
  assert.equal(line({ issue: 1, list: [bug(1, "direction"), bug(2, "direction")] }), null);
  // #1's form answered (Design) while #2 still waits for its form: still no line.
  assert.equal(line({ issue: 1, list: [bug(1, "design"), bug(2, "direction")] }), null);
  // A bug that waits from Triage or Direction had no form yet; from Design it had its form.
  /** @param {string} from @returns {Task} */
  const waits = (from) => {
    const t = bug(2, "waiting-issue");
    return /** @type {Task} */ ({ ...t, flow: { ...t.flow, from } });
  };
  assert.equal(line({ issue: 1, list: [bug(1, "design"), waits("triage")] }), null);
  assert.equal(line({ issue: 1, list: [bug(1, "design"), waits("direction")] }), null);
  assert.match(String(line({ issue: 1, list: [bug(1, "design"), waits("design")] })), /^MORE WORK:/); // prettier-ignore
  forgetAsked();
  // Pair: each bug had its form: the line comes; and the same board with no route.
  assert.match(String(line({ issue: 1, list: [bug(1, "design"), bug(2, "contract")] })), /^MORE WORK:/); // prettier-ignore
  forgetAsked();
  assert.match(String(line({ issue: 1, list: [flow(1, "direction"), flow(2, "triage")] })), /^MORE WORK:/); // prettier-ignore
});

test("repos x and y: a bare number in the tag finds its repo-keyed flow, so it is running", () => {
  const list = [aim("parallel", 3, [{ issue: "x#84" }, { issue: 85 }]), flow("x#84", "direction"), flow("x#85", "build")]; // prettier-ignore
  assert.match(String(line({ issue: "x#84", list })), /^MORE WORK: 1 of 3 /);
});

test("no line with no free place: the owner's number, or 3 until the owner picks", () => {
  const three = [flow(84, "direction"), flow(85, "build"), flow(86, "review")];
  assert.equal(line({ list: three }), null);
  assert.equal(line({ list: [aim("parallel", 1, [{ issue: 84 }]), flow(84, "design")] }), null);
  assert.match(String(line({ list: [aim("parallel", 5, [{ issue: 84 }]), ...three] })), /^MORE WORK: 2 of 5 /); // prettier-ignore
});

test("at most once a day in each chat: the same chat the same day gets no second line", () => {
  assert.match(String(line({})), /^MORE WORK:/);
  assert.equal(line({}), null);
  assert.match(String(line({ key: "chat-b" })), /^MORE WORK:/);
  assert.match(String(line({ now: "2026-12-25T10:00:00.000Z" })), /^MORE WORK:/);
});

test("a mark on a new day drops the entries of earlier days and keeps today's", () => {
  const next = "2026-12-25T10:00:00.000Z";
  assert.match(String(line({ key: "old" })), /^MORE WORK:/);
  assert.match(String(line({ key: "today", now: next })), /^MORE WORK:/);
  // The entry of the earlier day is gone: the same chat on that day is asked again.
  assert.match(String(line({ key: "old" })), /^MORE WORK:/);
  // Pair: the new day's entry stayed.
  assert.equal(line({ key: "today", now: next }), null);
});

test("an issue that only waits takes no place: proof, another issue, information, build outside", () => {
  const waiting = ["waiting-proof", "waiting-issue", "needs-information"].map((at, i) => flow(90 + i, at)); // prettier-ignore
  assert.equal(placesTaken(waiting, false), 0);
  assert.equal(placesTaken([flow(93, "build")], true), 0);
  // Pair: the same Build inside the hub, and a step, take a place.
  assert.equal(placesTaken([flow(93, "build"), flow(94, "review")], false), 2);
  assert.equal(DEFAULT_PLACES, 3);
});

test("the start uses the same count: a waiting issue frees its place for a new one", () => {
  const tag = aim("parallel", 2, [{ issue: 1 }, { issue: 2 }, { issue: 3 }]);
  const lines = objectiveLines([tag, flow(1, "waiting-proof"), flow(2, "review")], {});
  assert.match(String(lines?.[2]), /^#3 start:/);
  const held = objectiveLines([tag, flow(1, "build"), flow(2, "review")], {});
  assert.match(String(held?.[2]), /^#3 over the guideline of 2/);
});

test("one after the other: what runs goes on, nothing new starts beside it", () => {
  const tag = aim("serial", 1, [{ issue: 1 }, { issue: 2 }, { issue: 3 }]);
  const lines = objectiveLines([tag, flow(1, "review"), flow(2, "triage")], {}) ?? [];
  assert.match(String(lines[0]), /^#1 is at Review/);
  assert.match(String(lines[1]), /^#2 is at Triage/);
  assert.equal(lines[2], "#3 waits: serial, behind #1");
});

test("#350: the form the line names opens through the form tool's check, and the line prints it whole", () => {
  assert.equal(formRefusal(/** @type {import("../../../lib/types.js").FormSpec} */ (MORE_WORK_FORM)), undefined); // prettier-ignore
  const options = MORE_WORK_FORM.fields[0]?.options ?? [];
  assertTradeOffs(options, "more work");
  const out = String(line({}));
  for (const o of options)
    assert.ok(out.includes(`{label:"${o.label}",description:"${o.description}",upside:"${o.upside}",downside:"${o.downside}"}`), o.label); // prettier-ignore
});
