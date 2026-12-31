// What a write that goes out (the push, the merges) asks first, inside the repo's turn (#345): no
// stop, no pause, the issue still at Publish, the branch head still the reviewed commit. If not,
// nothing goes out. A stop during the write itself does not end it: it gets `x.lateMs` more (then
// it is ended), and origin is read once: the answer says landed, not landed or not known.
import { ISSUEKIT } from "../core/config.js";
import { closeReason, isHurried, onHurry } from "../core/kill-tree.js";
import { parseJson } from "./publish-parts.io.js";

/** @typedef {import("./publish-parts.io.js").Io} Io */
/** @typedef {import("./publish-parts.io.js").PublishCtx} PublishCtx */
/** @typedef {import("./publish-parts.io.js").RunOut} RunOut */
/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
/** The reads of the check; the tool passes the board's (publish-tool.js). `paused`: the pause's
 * refusal text, or null. `atPublish`: is the issue's flow task still at Publish? `partsAnswer`
 * (#345): what the owner said on the parts card about reviewing `commit` in all its parts.
 * @typedef {{ paused: (ctx: PublishCtx) => string | null, atPublish: (ctx: PublishCtx) => boolean,
 *   partsAnswer?: (ctx: PublishCtx, commit: string) => "yes" | "no" | "not asked" }} OutReads */
/** The head a push or merge must still find: `ref` read in `cwd` must be `want`.
 * @typedef {{ cwd: string, ref: string, want: string }} HeadPin */

/** Milliseconds a read of origin after a stop may take. */
const READ_MS = 30_000;
/** @param {string} sha */
const short = (sha) => sha.slice(0, 12) || "(none)";

/** The commit `ref` names in `cwd`, lowercase; "" when unreadable or when the check is not wired
 * (`x.out` absent: the parts' own tests, which run no reads of the check).
 * @param {Io} x @param {string} cwd @param {string} ref @returns {Promise<string>} */
export async function headOf(x, cwd, ref) {
  if (!x.out) return "";
  const r = await x.calm("git", ["rev-parse", "--verify", `${ref}^{commit}`], { cwd });
  return r.code === 0 ? r.stdout.trim().toLowerCase() : "";
}

/** Null when the write may go out; else why nothing went out. Read inside the repo's turn, the
 * first thing there; the pause, board and head reads only when the tool wired them (`x.out`).
 * The head is read FIRST: the stop, pause and board answers come after the last await, so a stop
 * that arrives during the read is seen (the caller starts the write with no await between).
 * @param {Io} x @param {PublishCtx} ctx @param {string} what the write's name
 * @param {HeadPin} [head] @returns {Promise<PartResult | null>} */
export async function mayGoOut(x, ctx, what, head) {
  const seen = head && x.out ? await headOf(x, head.cwd, head.ref) : undefined;
  if (x.stopped()) return { blocked: "stopped", text: `Stopped before the ${what}: nothing went out.` }; // prettier-ignore
  const pause = x.out?.paused(ctx);
  if (pause) return { blocked: "paused", text: pause };
  if (x.out && !x.out.atPublish(ctx))
    return { blocked: "not-at-publish", text: `Issue #${String(ctx.issue).replace(/^#/, "")} is no longer at Publish, so the ${what} did not run: nothing went out.` }; // prettier-ignore
  if (!head || seen === undefined || seen === head.want.toLowerCase()) return null;
  return { blocked: "head-moved", text: `${head.ref} is at ${short(seen)}, not at the reviewed commit ${short(head.want)}, so the ${what} did not run: nothing went out. Call publish again: the new head is reviewed.` }; // prettier-ignore
}

/** What `outward` answers when the stop came before it started: nothing ran. */
const NOT_STARTED = { code: 1, stdout: "", stderr: "stopped before it started" };

/** `cmd` through the runner without the stop: a stop gives it `x.lateMs` more, then ends it
 * (`stopped` in its answer). Already stopped: it does not start (NOT_STARTED).
 * @param {Io} x @param {string} cmd @param {string[]} args
 * @param {{ cwd: string }} opts @returns {Promise<RunOut>} */
export async function outward(x, cmd, args, opts) {
  if (x.stopped()) return { ...NOT_STARTED };
  const late = new AbortController();
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  const onStop = () => {
    timer = setTimeout(() => {
      late.abort();
    }, x.lateMs);
  };
  const signal = x.signal;
  signal?.addEventListener("abort", onStop, { once: true });
  // The server closes: no 60 s; the command is ended now with the close's 1 s wait (#345).
  const offClose = onHurry(() => {
    clearTimeout(timer);
    late.abort(closeReason("the server closes"));
  });
  try {
    return await x.calm(cmd, args, { ...opts, signal: late.signal });
  } finally {
    signal?.removeEventListener("abort", onStop);
    offClose();
    clearTimeout(timer);
  }
}

/** The answer when the server closed during a push or merge: it was ended, and nothing is read
 * (the close has no time for it); the next publish's own checks read origin. @param {string} said */
const closedDuring = (said) => ({ blocked: "server-closed", text: `${said}: the server closed and it was ended, so whether it landed is not known` }); // prettier-ignore

/** An issuekit verb run outward. @param {Io} x @param {string[]} args @param {string} cwd */
export const issuekitOut = (x, args, cwd) => outward(x, process.execPath, [ISSUEKIT, ...args], { cwd }); // prettier-ignore

/** Does origin's branch tip `at` contain `want` (the same commit, or `want` an ancestor of it, read
 * locally)? Null: not known (the read failed, e.g. `at` is not in this checkout: exit 128).
 * @param {Io} x @param {string} cwd @param {string} at @param {string} want @returns {Promise<boolean | null>} */
async function contains(x, cwd, at, want) {
  if (at === want.toLowerCase()) return true;
  const r = await x.calm("git", ["merge-base", "--is-ancestor", want, at], { cwd, timeoutMs: READ_MS }); // prettier-ignore
  return r.code === 0 ? true : r.code === 1 ? false : null;
}

/** After a stop during a push (`p`). The push ended by itself with exit 0: landed (its own answer).
 * Else origin's branch is read once: it contains `want`: landed; a push refused by itself: not
 * landed; unreadable, or the push ended late: not known.
 * @param {Io} x @param {PublishCtx} ctx @param {RunOut} p @param {{ remote: string, want: string }} o
 * @returns {Promise<PartResult>} */
export async function pushAfterStop(x, ctx, p, { remote, want }) {
  const said = `Stopped during the push of ${ctx.branch}`;
  const landed = (/** @type {string} */ how) => ({ ok: /** @type {const} */ (true), note: `${said}: ${how}, so it landed`, facts: { pushed: { branch: ctx.branch, remote } } }); // prettier-ignore
  if (p.code === 0 && !p.stopped) return landed(`the push of ${short(want)} ended by itself and succeeded`); // prettier-ignore
  if (isHurried()) return closedDuring(said);
  const r = await x.calm("git", ["ls-remote", "--heads", remote, `refs/heads/${ctx.branch}`], { cwd: ctx.worktree, timeoutMs: READ_MS }); // prettier-ignore
  const at = r.code === 0 ? (r.stdout.split(/\s/)[0] ?? "").toLowerCase() : null;
  const has = at ? await contains(x, ctx.worktree, at, want) : null;
  if (has) return landed(`origin's branch at ${short(String(at))} contains ${short(want)}`);
  if (at === null || has === null || p.stopped)
    return { blocked: "push-stopped", text: `${said}: ${at === null ? "origin could not be read" : has === null ? `origin's branch is at ${short(at)}, a commit this checkout cannot compare` : `the push was ended after ${x.lateMs / 1000} s and origin's branch is at ${short(at)}`}, so whether it landed is not known.` }; // prettier-ignore
  return { blocked: "push-stopped", text: `${said}: origin's branch is at ${short(at)}, not ${short(want)}, so it did not land.` }; // prettier-ignore
}

/** After a stop during a merge (`r`): pull request `pr` read once. Merged: landed; open after a
 * merge that ended by itself: not landed; unreadable, or the merge ended late: not known.
 * @param {Io} x @param {RunOut} r @param {{ pr: number, cwd: string, what: string }} o
 * @param {Record<string, unknown>} [facts] what a landed merge hands on @returns {Promise<PartResult>} */
export async function mergeAfterStop(x, r, { pr, cwd, what }, facts) {
  if (isHurried()) return closedDuring(`Stopped during the ${what} of pull request #${pr}`);
  const v = await x.calm("gh", ["pr", "view", String(pr), "--json", "state"], { cwd, timeoutMs: READ_MS }); // prettier-ignore
  const got = v.code === 0 ? /** @type {{ state?: unknown } | null} */ (parseJson(v.stdout)) : null;
  const said = `Stopped during the ${what} of pull request #${pr}`;
  if (got?.state === "MERGED") return { ok: true, note: `${said}: it is merged, so it landed`, ...(facts ? { facts } : {}) }; // prettier-ignore
  if (!got || r.stopped)
    return { blocked: `${what}-stopped`, text: `${said}: ${got ? `the merge was ended after ${x.lateMs / 1000} s and it is not merged` : "it could not be read"}, so whether it landed is not known.` }; // prettier-ignore
  return { blocked: `${what}-stopped`, text: `${said}: it is not merged, so it did not land.` };
}
