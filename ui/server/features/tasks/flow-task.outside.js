// Work built outside the hub (#191): the moves into Proof by an outside landing and their gate,
// the quiet outside Build, the time a landing must follow (`landAfter`), the evidence rule and the
// records guard at Proof → Done. Pure: every git read is injected (OutsideCheck, MissingAtRef).
import { DONE, entersFix } from "./flow-machine.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { dropsOf } from "./flow-machine.drops.js";

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").OutsideLanding} OutsideLanding */

/** The stored commit(s) of an outside landing: one record, or one per repo when 2+ landed (#198).
 * @typedef {OutsideLanding | OutsideLanding[]} OutsideRecord */
/** Whether a landing found for `issue` lets the flow go to Proof now; `state` is the flow before the
 * move (its `landAfter`). A pass names the commit(s) that landed.
 * @typedef {(issue: string, state: FlowState) => { ready: true, outside: OutsideRecord } | { ready: false, missing: string }} OutsideCheck */

/** The one reader of a stored `outside` (#198): every repo's commit; an old single record is a
 * list of one, none an empty list. @param {{ outside?: OutsideRecord }} holder @returns {OutsideLanding[]} */
export function outsideList(holder) {
  const o = holder.outside;
  if (!o) return [];
  return Array.isArray(o) ? o : [o];
}

/** The stored shape of `list`: one commit as the single record (a one-repo project's shape stays as
 * it was), 2+ as the list. @param {OutsideLanding[]} list @returns {OutsideRecord} */
export const outsideRecord = (list) => (list.length === 1 ? /** @type {OutsideLanding} */ (list[0]) : list); // prettier-ignore
/** The held client records of an outside flow (`kind/slug`) that are not at its landed ref.
 * @typedef {(state: FlowState) => string[]} MissingAtRef */

/** The states an outside landing moves to Proof; Fix (#241): a failed proof of outside work waits
 * there for its new commit (after the `landAfter` set on entering Fix). */
export const OUTSIDE_SOURCES = Object.freeze(["plan", "build", "fix", "ready-not-published"]);

/** The steps an outside landing leaves only in a project built outside the hub, by name. */
const STEP_NAMES = Object.freeze(/** @type {Record<string, string>} */ ({ plan: "Plan", build: "Build", fix: "Fix" })); // prettier-ignore

/** Whether an outside landing leaves `from` only in a project built outside the hub (Plan, Build,
 * Fix); Ready, not published exists only where the agent does not push, in every project.
 * @param {string} from */
export const needsBuildOutside = (from) => Object.hasOwn(STEP_NAMES, from);

/** @param {string} from @param {string} to */
export const isOutsideMove = (from, to) => to === "proof" && OUTSIDE_SOURCES.includes(from);

/** The OutsideCheck of a move whose caller gave none: it fails closed. @type {OutsideCheck} */
export const NO_OUTSIDE_CHECK = () => ({
  ready: false,
  missing:
    "no outside landing check was given to this move; only a commit of the issue on main moves it to Proof",
});

/** The MissingAtRef of a move whose caller gave none: every held record counts as missing.
 * @type {MissingAtRef} */
export const ALL_HELD = (state) => (state.held ?? []).map((h) => `${h.kind}/${h.slug}`);

/** The outside check and records reader a store move uses: the caller's, else the ones that fail
 * closed. @param {{ outsideCheck?: OutsideCheck, missingAtRef?: MissingAtRef }} opts */
export const outsideDefaults = (opts) => ({
  outsideCheck: opts.outsideCheck ?? NO_OUTSIDE_CHECK,
  missingAtRef: opts.missingAtRef ?? ALL_HELD,
});

/** Why an outside Build takes no wait and no question. @param {string} issue */
export const waitsForCommit = (issue) =>
  `${issueLabel(issue)} is at Build in a project built outside the hub: it waits for its commit on main, which moves it to Proof by itself. No move to Waiting for the owner and no question; stop here.`;

/** What the outside rules say of the move of `current` to `to`, or undefined when they say nothing
 * (the other checks of flowRules apply). `missing` refuses it; a pass of the landing gate carries
 * `landing: "merged"` and the commit (`outside`). With no `outsideCheck` / `missingAtRef` (flowNext,
 * pure) those two checks are not run.
 * @param {FlowState} current @param {string} to @param {string} issue
 * @param {{ buildOutside?: boolean, outsideCheck?: OutsideCheck, missingAtRef?: MissingAtRef }} opts
 * @returns {{ missing: string | null, landing?: "merged", outside?: OutsideRecord } | undefined} */
export function outsideGate(current, to, issue, opts) {
  if (opts.buildOutside && current.at === "build" && to === "waiting-owner")
    return { missing: waitsForCommit(issue) };
  const landed = outsideList(current);
  if (current.at === "proof" && to === DONE && landed.length && opts.missingAtRef) {
    const gone = opts.missingAtRef(current);
    const at = landed.map((o) => `${o.ref} (${o.sha.slice(0, 12)})${landed.length > 1 ? ` in ${o.repo}` : ""}`).join(", "); // prettier-ignore
    return {
      missing: gone.length
        ? `stored client record(s) held on the flow are not at the landed ref ${at}: ${gone.join(", ")}. Land them on main with the outside work, then close.`
        : null,
    };
  }
  if (!isOutsideMove(current.at, to)) return undefined;
  if (needsBuildOutside(current.at) && !opts.buildOutside)
    return {
      missing: `${STEP_NAMES[current.at] ?? current.at} → Proof is only for a project built outside the hub ("build": "outside" in .xenomoon/settings.json).`,
    };
  if (!opts.outsideCheck) return { missing: null };
  const c = opts.outsideCheck(issue, current);
  return c.ready
    ? { missing: null, landing: "merged", outside: c.outside }
    : { missing: c.missing };
}

/** May the orchestrator stop at `at` under `buildOutside`: an outside Build waits quietly, and so
 * does an outside Fix, for the new commit after a failed proof (#241, F4).
 * @param {string} at @param {boolean | undefined} buildOutside */
export const outsideStop = (at, buildOutside) => !!buildOutside && (at === "build" || at === "fix");

/** Whether flowNext lists the move: the moves into Proof by an outside landing only in a project
 * built outside the hub. @param {string} from @param {string} to @param {boolean | undefined} buildOutside */
export const listsMove = (from, to, buildOutside) => !!buildOutside || !isOutsideMove(from, to);

/** `next` with `landAfter: now` when the move from `current` starts a new implementation attempt:
 * Design → Plan, a new entry into Fix (entersFix: counted or free, never a return from a wait,
 * #217), a return to Design from a later step (the move that drops the Design, dropsOf). Else
 * `next` unchanged.
 * @param {FlowState} current @param {FlowState} next @param {string} now @returns {FlowState} */
export function stampLandAfter(current, next, now) {
  const planned = current.at === "design" && next.at === "plan";
  const fix = entersFix(current.at, next.at);
  const back = next.at === "design" && !!dropsOf(current, "design");
  return planned || fix || back ? { ...next, landAfter: now } : next;
}

/**
 * The evidence rule (#191): does commit `c` land issue `issue`? It cites the issue in the repo's
 * issue reference form (`cited`, citedIssues of ui/server/cli/issuekit-push.js on its subject) and
 * its commit time is after `landAfter`; with no `landAfter` (a placed flow) the citation is enough.
 * @param {{ cited: string[], time: string }} c @param {string} issue @param {string} [landAfter]
 * @returns {boolean} */
export function commitLands(c, issue, landAfter) {
  if (!c.cited.includes(issue)) return false;
  if (!landAfter) return true;
  const at = Date.parse(c.time);
  const after = Date.parse(landAfter);
  return Number.isFinite(at) && Number.isFinite(after) && at > after;
}
