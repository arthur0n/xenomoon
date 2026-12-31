// #345 slices 5 and 7 in the push part: the review's "part N of M" lines reach the call's progress
// as they come; above its limit the review's ask stops the part with the fixed ask line; the owner's
// yes for this commit adds `--owner-yes <commit>`; a yes for another commit asks again; a no runs
// no review. Fake runner (no git, no issuekit, no network); the card's answer read by the real
// partsAnswer over a made-up board.
import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultRun, io } from "./publish-parts.io.js";
import { PARTS_ASK_CODE, PARTS_NO_CODE, pushPart } from "./publish-parts.pr.js";
import { askLine } from "../cli/security-review.ask.js";
import { partsAnswer } from "../features/tasks/tasks-store.wait.parts.js";
import { BRANCH, HEAD, OLD, ctxOf, fail, ok } from "./publish-parts.fixture.js";

/** @typedef {import("./publish-parts.io.js").Run} Run */
/** @typedef {import("../../lib/types.js").Task} Task */

/** The board of #159 at Publish with the owner's pick `said` for `commit` (none: not asked).
 * @param {"yes" | "no"} [said] @param {string} [commit] @returns {Task[]} */
const board = (said, commit = HEAD) => [/** @type {Task} */ (/** @type {unknown} */ ({ id: "t1", kind: "flow", status: "in_progress", title: "#159", flow: { issue: "159", at: "publish", ...(said ? { partsAsk: { parts: 60, commit, said } } : {}) } }))]; // prettier-ignore

/**
 * pushPart over a runner whose review prints `lines` on stdout, line by line, and answers `review`.
 * @param {{ list: Task[], review?: { code: number, stdout: string, stderr: string }, lines?: string[] }} o
 */
async function push(o) {
  /** @type {string[][]} */ const reviews = [];
  /** @type {string[]} */ const counted = [];
  /** @type {Run} */
  const run = async (cmd, args, opts) => {
    if (cmd === "git" && args[0] === "rev-parse") return ok(`${HEAD}\n`);
    if (cmd === process.execPath && args[1] === "security-review") {
      reviews.push(args.slice(1));
      for (const l of o.lines ?? []) opts.onLine?.(l);
      return o.review ?? ok("PASS");
    }
    if (cmd === process.execPath && args[1] === "push-check") return ok("nothing to publish");
    return fail(`no rule for ${cmd} ${args.join(" ")}`);
  };
  const out = { paused: () => null, atPublish: () => true, partsAnswer: (/** @type {{ issue: string | number }} */ c, /** @type {string} */ commit) => partsAnswer(o.list, String(c.issue), commit) }; // prettier-ignore
  const progress = { stage: () => {}, count: (/** @type {string} */ s, /** @type {string} */ t) => void counted.push(`${s}: ${t}`), done: () => {} }; // prettier-ignore
  const r = await pushPart(io(run, { out })).run(/** @type {any} */ ({ ...ctxOf(), progress }));
  return { r, reviews, counted };
}

test("the review's part lines reach the progress as they come; other lines do not", async () => {
  const { counted } = await push({ list: board(), lines: ["part 1 of 2", "something else", "part 2 of 2"] }); // prettier-ignore
  assert.deepEqual(counted, ["push: part 1 of 2", "push: part 2 of 2"]);
});

test("not asked: the review runs without the yes; its ask stops the part with the fixed ask line", async () => {
  const review = fail(`STOP — more than 50\n${askLine(60, HEAD)}`);
  const { r, reviews } = await push({ list: board(), review });
  assert.deepEqual(reviews, [["security-review", BRANCH]]);
  assert.deepEqual(r, { blocked: PARTS_ASK_CODE, text: askLine(60, HEAD) });
});

test("the owner's yes for this commit: the review runs with --owner-yes <commit>", async () => {
  const { r, reviews } = await push({ list: board("yes") });
  assert.deepEqual(reviews, [["security-review", BRANCH, "--owner-yes", HEAD]]);
  assert.deepEqual(r, { ok: true });
});

test("a yes for another commit counts as not asked: no --owner-yes, the review asks again", async () => {
  const { r, reviews } = await push({ list: board("yes", OLD), review: fail(askLine(60, HEAD)) });
  assert.deepEqual(reviews, [["security-review", BRANCH]]);
  assert.equal("blocked" in r && r.blocked, PARTS_ASK_CODE);
});

test("the owner's no for this commit: no review runs, the part stops for the move to Ready, not published", async () => {
  const { r, reviews } = await push({ list: board("no") });
  assert.deepEqual(reviews, []);
  assert.equal("blocked" in r && r.blocked, PARTS_NO_CODE);
});

test("the real runner hands each whole stdout line to onLine as it comes, the last one too", async () => {
  /** @type {string[]} */ const lines = [];
  const script =
    "process.stdout.write('part 1 of 2\\npart 2'); setTimeout(() => process.stdout.write(' of 2\\n'), 20);";
  const r = await defaultRun(process.execPath, ["-e", script], { cwd: process.cwd(), onLine: (l) => void lines.push(l) }); // prettier-ignore
  assert.equal(r.code, 0);
  assert.deepEqual(lines, ["part 1 of 2", "part 2 of 2"]);
});
