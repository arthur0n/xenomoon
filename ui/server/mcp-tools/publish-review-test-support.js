// Test support for the publish tool's review tests (#164), not a test file itself: a temp board
// with #159 at Publish, the publish tool with the real pull-request, review and merge parts over
// a fake gh and a reviewer stub, and the gh the owner's "Merge as it is" reads and posts with.
// Import it with `await import` AFTER setting GAME_DIR to a temp dir.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { formatReviewReceipt } from "../../lib/merge-decision.js";
import * as store from "../features/tasks/tasks-store.js";
import { publishTool } from "./publish-run-test-support.js";
import { makeParts } from "./publish-parts.js";
import { fakeRun, ok, prRow } from "./publish-parts.fixture.js";

export const NOW = "2026-12-11T10:00:00.000Z";
export const HEAD = "a".repeat(40);
export const OLD = "b".repeat(40);
export const COUNTS = { p0: 0, p1: 1, p2: 2, p3: 0 };
/** The review's text: complete, longer than a task note may be. */
export const FINDINGS = `## [P1] login bypass\n- what: a guest reaches /admin.\n${"- where: src/auth/guard.js, the role check before the route.\n".repeat(12)}`; // prettier-ignore
const PASS = { p0: 0, p1: 0, p2: 0, p3: 0 };
const WAYS = /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" });
const scratch = () => /** @type {string} */ (process.env.GAME_DIR);

/** @typedef {typeof COUNTS} Counts */

/** @param {string} sha @param {"pass" | "fix" | "accepted" | "rejected"} verdict @param {Counts} [counts]
 * @param {string} [reviewer] the Claude reviewer's name (#272), none for Codex */
export const receipt = (sha, verdict, counts = COUNTS, reviewer) =>
  formatReviewReceipt({ sha, verdict, counts: verdict === "pass" ? PASS : counts, reviewer }); // prettier-ignore

/** The board with #159 at Publish, its 3 fix rounds used. @param {Record<string, unknown>} [flow] */
export function seed(flow = {}) {
  const dir = path.join(scratch(), ".xenomoon");
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const f = { issue: "159", at: "publish", triage: 0, fix: 3, ...flow };
  const task = { id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow: f }; // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([task]));
}

/** The flow state of #159 on the board. */
export const flow = () => /** @type {import("../../lib/types.js").FlowState} */ (store.readTasks().find((t) => t.kind === "flow")?.flow); // prettier-ignore

/** The Publish exit check's readers: How far merged, the pull request merged. @param {string} head */
const readersOf = (head) => ({
  /** @param {string[]} args */
  gh: (args) =>
    args[0] === "issue"
      ? JSON.stringify({ body: "How far: merged" })
      : JSON.stringify([{ number: 7, title: "fix (#159)", body: "", state: "MERGED", baseRefName: "main", headRefName: "fix/159", headRefOid: head, mergeCommit: { oid: "m".repeat(40) } }]), // prettier-ignore
  git: () => "",
  ways: () => WAYS,
  repo: () => "o/r",
  config: () => null,
});

/**
 * The tool with the real pull-request, review and merge parts over a fake gh whose pull request
 * has head `head` and the comments `comments` (the reviewer stub appends its receipt there, the
 * owner's acceptance through `acceptGh` too).
 * `findings`: the review's text (default FINDINGS); `kept`: a re-check's findings with their ids
 * (codex-tool.pr-recheck.js mergeRecheck); a `gh pr comment 7 --body` appends its body.
 * `reviewer`: the Claude reviewer the stub's receipt names (#272).
 * @param {{ head?: string, comments: string[], verdict?: "pass" | "fix", counts?: Counts, findings?: string, kept?: { findings: import("../../lib/types.js").ReviewFinding[] }, reviewer?: string }} o */
export function rig(o) {
  const head = o.head ?? HEAD;
  const counts = o.counts ?? COUNTS;
  const reviews = { count: 0 };
  /** @param {unknown} _input @param {unknown} _send */
  const review = async (_input, _send) => {
    reviews.count++;
    const verdict = o.verdict ?? "fix";
    o.comments.push(receipt(head, verdict, counts, o.reviewer));
    return { posted: true, verdict, counts: verdict === "pass" ? PASS : counts, head, pr: 7, issue: "159", text: "posted", receipt: "receipt posted", findings: o.findings ?? FINDINGS, ...(o.kept ? { kept: o.kept } : {}) }; // prettier-ignore
  };
  const bodies = () => o.comments.map((body) => ({ body }));
  const view = () => ok(JSON.stringify({ headRefOid: head, comments: bodies() }));
  const f = fakeRun([
    ["gh pr list --head", prRow("OPEN", head)],
    ["issuekit pr merge 7", ok("merged ✓ PR #7")],
  ]);
  // the view answers the comments as they are at the call
  const run = /** @type {typeof f.run} */ (async (cmd, args, opts) => (args.join(" ").startsWith("pr view 7 --json headRefOid,comments") ? (f.calls.push(`gh ${args.join(" ")} @${opts.cwd}`), view()) : f.run(cmd, args, opts))); // prettier-ignore
  const runWithPost = /** @type {typeof f.run} */ (async (cmd, args, opts) => (args.join(" ").startsWith("pr comment 7 --body") ? (f.calls.push(`gh pr comment 7 @${opts.cwd}`), o.comments.push(String(args.at(-1))), ok()) : run(cmd, args, opts))); // prettier-ignore
  const real = makeParts({ run: runWithPost, review: /** @type {any} */ (review) });
  const pass = (/** @type {string} */ name) => ({ name, run: () => ({ ok: /** @type {const} */ (true) }) }); // prettier-ignore
  const parts = { ...real, push: pass("push"), "ci-wait": pass("ci-wait"), cleanup: pass("cleanup") }; // prettier-ignore
  const locate = () => ({ worktree: "/w/159", branch: "fix/159", head, main: "/w/main" });
  const deps = {
    projectDir: scratch(),
    locate,
    readWays: () => WAYS,
    readHowFar: () => /** @type {import("../cli/how-far.js").HowFar} */ ("merged"),
    parts,
    publishDeps: readersOf(head),
    now: () => NOW,
  };
  const t = publishTool(() => {}, deps);
  const call = async () => {
    const r = await t.handler({ issue: 159, retry: undefined }, {});
    return /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "";
  };
  /** The gh of the owner's acceptance (publish-accept.js): the view, and the post appended.
   * @param {string[]} args @param {{ cwd: string, input?: string }} opts */
  const acceptGh = (args, opts) => {
    f.calls.push(`gh ${args.slice(0, 3).join(" ")} @${opts.cwd}`);
    if (args[1] === "view")
      return ok(JSON.stringify({ number: 7, headRefOid: head, comments: bodies() }));
    o.comments.push(opts.input ?? "");
    return ok();
  };
  return { reviews, calls: f.calls, call, acceptDeps: { gh: acceptGh, locate, projectDir: scratch() } }; // prettier-ignore
}
