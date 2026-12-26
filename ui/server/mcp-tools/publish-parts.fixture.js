// Fakes for the Publish parts' tests: a runner answering by prefix, a ctx, the parts read loosely.
// No git, gh, Codex or timers.
import assert from "node:assert/strict";
import { makeParts } from "./publish-parts.js";

export const HEAD = "a".repeat(40);
export const OLD = "b".repeat(40);
export const BRANCH = "fix/159-publish";
/** @typedef {import("./publish-parts.js").RunOut} RunOut */
/** @typedef {import("./publish-parts.js").PublishCtx} PublishCtx */
/** @typedef {import("./publish-parts.js").PartDeps} PartDeps */
/** @typedef {{ ok?: true, facts?: Record<string, unknown>, repair?: true, blocked?: string, text?: string }} AnyResult */
/** @typedef {{ run: (ctx: PublishCtx) => Promise<AnyResult>, done: (ctx: PublishCtx) => Promise<boolean> }} LoosePart */
/** @typedef {"push" | "pull-request" | "review" | "ci-wait" | "merge" | "pull-request-main" | "review-main" | "merge-main" | "deploy-check" | "cleanup"} Name */

/** @param {string} [stdout] @returns {RunOut} */
export const ok = (stdout = "") => ({ code: 0, stdout, stderr: "" });
/** @param {string} stderr @param {string} [stdout] @param {number} [code] @returns {RunOut} */
export const fail = (stderr, stdout = "", code = 1) => ({ code, stdout, stderr });

/** A runner answering by the first rule whose prefix starts the call; every call is recorded,
 * with its time limit in `limits`. An issuekit call is keyed "issuekit <verb ...>". A rule given
 * a list answers its entries in turn (the last one repeats).
 * @param {[string, RunOut | RunOut[]][]} rules */
export function fakeRun(rules) {
  /** @type {string[]} */ const calls = [];
  /** @type {(number | undefined)[]} */ const limits = [];
  /** @type {import("./publish-parts.js").Run} */
  const run = async (cmd, args, { cwd, timeoutMs }) => {
    const key = cmd === process.execPath ? `issuekit ${args.slice(1).join(" ")}` : `${cmd} ${args.join(" ")}`; // prettier-ignore
    calls.push(`${key} @${cwd}`);
    limits.push(timeoutMs);
    const hit = rules.find(([pre]) => key.startsWith(pre));
    if (!hit) return fail(`no rule for ${key}`);
    const a = hit[1];
    return Array.isArray(a) ? (a.length > 1 ? /** @type {RunOut} */ (a.shift()) : /** @type {RunOut} */ (a[0])) : a; // prettier-ignore
  };
  return { run, calls, limits };
}

/** @param {Partial<PublishCtx>} [extra] @returns {PublishCtx} */
export const ctxOf = (extra = {}) => ({
  issue: "159",
  projectDir: "/cfg",
  mainDir: "/p",
  worktree: "/p-159",
  branch: BRANCH,
  ways: null,
  howFar: "merged",
  ...extra,
});
/** @param {string} state @param {string} [head] @param {number} [number] */
export const prRow = (state, head = HEAD, number = 7) => ok(JSON.stringify([{ number, headRefOid: head, state }])); // prettier-ignore
export const never = async () => assert.fail("must not be called");

/** A clock that moves only when told: `sleep` moves it by its time and records it (#163). */
export function fakeClock() {
  const c = { t: 1_000_000, sleeps: /** @type {number[]} */ ([]) };
  return {
    c,
    now: () => c.t,
    /** @param {number} ms */
    sleep: async (ms) => {
      c.sleeps.push(ms);
      c.t += ms;
    },
  };
}

/** gh's answer when the repo has no label `run-tests` (#256: the tests are not held). */
export const NO_HELD_LABEL = fail("gh: Not Found (HTTP 404)");
export const HELD_LABEL_READ = "gh api repos/{owner}/{repo}/labels/run-tests";

/** The parts over a fake runner; a part's result is read loosely. The security review (#255)
 * passes and the repo holds no tests (#256) unless a rule of the test answers it first.
 * @param {[string, RunOut | RunOut[]][]} rules @param {Record<string, unknown>} [deps] */
export const parts = (rules, deps = {}) => {
  const f = fakeRun([...rules, ["issuekit security-review", ok("PASS")], [HELD_LABEL_READ, NO_HELD_LABEL]]); // prettier-ignore
  const made = makeParts(/** @type {PartDeps} */ ({ run: f.run, review: never, waitForRunId: never, ...deps })); // prettier-ignore
  /** @type {Record<string, LoosePart>} */ const p = {};
  for (const [name, part] of Object.entries(made)) {
    /** @param {PublishCtx} ctx */
    const chainCtx = (ctx) => /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (ctx));
    p[name] = {
      run: async (ctx) => /** @type {AnyResult} */ (await part.run(chainCtx(ctx))),
      done: async (ctx) => (part.done ? await part.done(chainCtx(ctx)) : false),
    };
  }
  return { f, p: /** @type {Record<Name, LoosePart>} */ (p) };
};
