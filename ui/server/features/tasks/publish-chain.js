// The Publish chain (#159): runs its parts in a fixed order and stops at the first that fails,
// and names the parts for a project's way of working and an issue's How far. Pure: every real
// action is a part handed in by the caller; the route comes from `ui/lib/stop-points.js`.
import { routeStop, stopAllows, stopRoute } from "../../../lib/stop-points.js";

/** @typedef {import("../../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../../../lib/stop-points.js").StopMove} StopMove */
/**
 * @typedef {"push" | "pull-request" | "review" | "ci-wait" | "merge" | "pull-request-main"
 *   | "review-main" | "merge-main" | "deploy-check" | "cleanup"} PartName */
/** @typedef {Record<string, unknown>} ChainCtx */
/** A part that went through; `facts` are merged into the ctx the later parts get; `note`: what
 * else it did, and `warn`: what it left that holds up nothing, both in lines, said in the answer (#320). */
/** @typedef {{ ok: true, facts?: ChainCtx, note?: string, warn?: string }} PartOk */
/** A step can repair it: the caller sends the issue to Fix; `facts` are merged into the ctx the
 * caller gets back (the review's findings, #164). */
/** @typedef {{ repair: true, text: string, facts?: ChainCtx }} PartRepair */
/** Nothing can repair it; `blocked` is a short code (e.g. "crashed"). */
/** @typedef {{ blocked: string, text: string }} PartBlocked */
/** The chain stops for the owner (#189): neither Fix nor a block; `facts` are merged into the ctx
 * the caller gets back (the develop → main review the owner judges). */
/** @typedef {{ stopped: true, text: string, facts?: ChainCtx }} PartStopped */
/** @typedef {PartOk | PartRepair | PartBlocked | PartStopped} PartResult */
/**
 * @typedef {{ name: string, done?: (ctx: ChainCtx) => Promise<boolean> | boolean,
 *   run: (ctx: ChainCtx) => Promise<PartResult> | PartResult }} ChainPart */
/** @typedef {"done" | "skipped" | "failed"} StepOutcome */
/** @typedef {{ name: string, outcome: StepOutcome, note?: string, warn?: string }} ChainStep */
/** `halted` (#345): the publish's stop signal ended the chain (not "stopped": that one waits for the
 * owner's card, #189); nothing is to be saved as blocked, the parts done stay done.
 * @typedef {{ part: string, kind: "repair" | "blocked" | "stopped" | "halted", code: string | null, text: string }} ChainFailure */
/** @typedef {{ ok: boolean, steps: ChainStep[], failed: ChainFailure | null, ctx: ChainCtx }} ChainResult */

/** The note of a part whose `done` check said it was already done. */
export const ALREADY_DONE = "already done";

/** Every part name, in the order the chain runs them. */
export const PART_ORDER = Object.freeze(
  /** @type {PartName[]} */ ([
    "push",
    "pull-request",
    "review",
    "ci-wait",
    "merge",
    "pull-request-main",
    "review-main",
    "merge-main",
    "deploy-check",
    "cleanup",
  ]),
);

/**
 * The move of the route each git part needs. Review and CI wait gate the merge (publish.md: the
 * review comes "before the merge", the merge is `--when-green`), so they need the merge's move;
 * the develop → main review gates the merge into main (#189).
 * @type {Partial<Record<PartName, StopMove>>} */
const PART_MOVE = {
  push: "push",
  "pull-request": "pr",
  review: "merge",
  "ci-wait": "merge",
  merge: "merge",
  "pull-request-main": "pr-main",
  "review-main": "merge-main",
  "merge-main": "merge-main",
};

/**
 * One part's result as a failure, or null when it went through.
 * @param {string} name @param {PartResult} r @returns {ChainFailure | null} */
function failureOf(name, r) {
  if ("repair" in r && r.repair) return { part: name, kind: "repair", code: null, text: r.text };
  if ("stopped" in r && r.stopped) return { part: name, kind: "stopped", code: null, text: r.text };
  if ("blocked" in r) return { part: name, kind: "blocked", code: r.blocked, text: r.text };
  return null;
}

/**
 * Run one part: its done check, then its run. A throw is a "crashed" block.
 * @param {ChainPart} part @param {ChainCtx} ctx
 * @returns {Promise<{ skipped: true } | { result: PartResult }>} */
async function runPart(part, ctx) {
  try {
    if (part.done && (await part.done(ctx))) return { skipped: true };
    return { result: await part.run(ctx) };
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    return { result: { blocked: "crashed", text } };
  }
}

/** The text of a chain the stop ended. */
export const HALTED_TEXT = "The publish was stopped; the parts done stay done.";

/** The failure of a part the stop ended; `why`: the part's own answer, kept (a push the stop met
 * says whether it landed, #345). @param {string} part @param {string} [why] @returns {ChainFailure} */
const halted = (part, why) => ({ part, kind: "halted", code: "halted", text: why ? `${HALTED_TEXT}\n${why}` : HALTED_TEXT }); // prettier-ignore
/** The text of a part that did not go through, else undefined.
 * @param {string} name @param {{ skipped: true } | { result: PartResult }} out */
const whyOf = (name, out) => ("result" in out ? failureOf(name, out.result)?.text : undefined);

/**
 * Run the parts in order; stop at the first that fails. Parts after a failure are not named.
 * `signal` (#345): once it stopped, no part starts, and a part that did not go through (a run the
 * stop ended, a throw) is `halted`, never blocked or crashed.
 * @param {readonly ChainPart[]} parts @param {ChainCtx} [start] @param {AbortSignal} [signal]
 * @returns {Promise<ChainResult>} */
export async function runChain(parts, start = {}, signal) {
  let ctx = { ...start };
  /** @type {ChainStep[]} */
  const steps = [];
  for (const part of parts) {
    if (signal?.aborted) return { ok: false, steps, failed: halted(part.name), ctx };
    const out = await runPart(part, ctx);
    if (signal?.aborted && ("skipped" in out || failureOf(part.name, out.result))) {
      steps.push({ name: part.name, outcome: "failed" });
      return { ok: false, steps, failed: halted(part.name, whyOf(part.name, out)), ctx }; // prettier-ignore
    }
    if ("skipped" in out) {
      steps.push({ name: part.name, outcome: "skipped", note: ALREADY_DONE });
      continue;
    }
    const facts = "blocked" in out.result ? undefined : out.result.facts;
    if (facts) ctx = { ...ctx, ...facts };
    const failed = failureOf(part.name, out.result);
    if (failed) {
      steps.push({ name: part.name, outcome: "failed" });
      return { ok: false, steps, failed, ctx };
    }
    const { note, warn } = /** @type {PartOk} */ (out.result);
    steps.push({ name: part.name, outcome: "done", ...(note ? { note } : {}), ...(warn ? { warn } : {}) }); // prettier-ignore
  }
  return { ok: true, steps, failed: null, ctx };
}

/**
 * Is this non-git part on the chain? Deploy check: the route has `live` (the project's CI deploys
 * what lands on `main`, #201) and How far is `live`; a How far at the landing point lands on main
 * and leaves the deploy to the next scheduled one. With no recorded way the route is the full
 * list without `live`: the deploy check is at its last point. Cleanup: after the push on a way
 * with no pull request, else after the first merge.
 * @param {PartName} name @param {unknown} howFar @param {WaysOfWorking | null} ways */
function tailAllowed(name, howFar, ways) {
  const route = stopRoute(ways);
  if (name === "deploy-check" && !ways) return routeStop(howFar, ways) === route.at(-1);
  if (name === "deploy-check") return route.includes("live") && routeStop(howFar, ways) === "live";
  return stopAllows(howFar, route.includes("merged") ? "merge" : "push", ways);
}

/**
 * The ordered part names for a project's way of working and an issue's stored How far value.
 * A git part is on the chain when the route has its point and How far allows its move; an
 * unknown How far yields no part.
 * @param {WaysOfWorking | null} ways @param {unknown} howFar @returns {PartName[]} */
export function chainFor(ways, howFar) {
  return PART_ORDER.filter((name) => {
    const move = PART_MOVE[name];
    return move ? stopAllows(howFar, move, ways) : tailAllowed(name, howFar, ways);
  });
}
