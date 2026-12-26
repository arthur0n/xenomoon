// The issue's How far stop saved at Contract (#278): each move into Contract saves on the flow
// (FlowState.howFar) the owner's answered How far card for the issue, else the project's default
// stop. No stop, or a How far card still open: the move is refused, naming the ask. The store's
// move (tasks-store.js flowMove) calls it; issueStop (flow-objective.js) reads what it saved.
import { PROJECT_DIR } from "../../core/config.js";
import { homeOfKey, resolveGithubContext } from "../../../lib/github-context.js";
import { projectConfig } from "../../cli/issuekit-lib.js";
import { answeredPreset, cardIssue } from "../../../lib/question-preset.js";
import { openHowFarCard } from "../../../lib/question-preset.howfar.js";
import { stopOfLabel } from "../../../lib/stop-points.js";
import { readWaysOfWorking } from "../../../lib/ways-of-working.js";
import { issueArg, issueLabel } from "../../../lib/issue-ref.js";
import { findOpenFlow, isOpenFlow, issueKeyOf, stateOf } from "./flow-task.js";
import { WAITING_ISSUE, move } from "./flow-machine.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/stop-points.js").StopId} StopId */

/** The repo an issue's How far card is kept with: a repo key's home (#265), else the project's
 * issues repo (as the ask tool resolves it); null when none is named. Throws when the binding
 * cannot be read. @param {number | string} n the card's issue (cardIssue) @returns {string | null} */
export function howFarRepo(n) {
  if (typeof n === "string") return homeOfKey(n, PROJECT_DIR) ?? null;
  const config = (/** @type {string} */ d) => projectConfig(d);
  return resolveGithubContext(PROJECT_DIR, { config }).issuesRepo ?? null;
}

/** The message of an error. @param {unknown} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** The owner's answer on the issue's How far card: `{ stop }`, `{ error }` while a card is open or
 * the answer is no stop, or null when there is no card (or no repo to keep one with).
 * @param {Task[]} list @param {number | string} n @param {string | null} repo @param {string} head
 * @returns {{ stop: StopId } | { error: string } | null} */
function cardStop(list, n, repo, head) {
  if (!repo) return null;
  const open = openHowFarCard(list, { repo, issue: n });
  if (open)
    return { error: `${head} while its How far card ${open.id} is open: wait for the owner's answer there, then move it again. Nothing was moved.` }; // prettier-ignore
  const answer = answeredPreset(list, { preset: "how-far", repo, issue: n });
  if (answer === null) return null;
  const stop = stopOfLabel(answer);
  if (stop) return { stop };
  return { error: `${head}: the owner's How far answer "${answer}" is no stop. Ask again with the ask tool, kind "how-far", issue ${issueArg(n)}. Nothing was moved.` }; // prettier-ignore
}

/**
 * The stop a move of `issue` into Contract saves: the owner's answered How far card for it, else
 * the project's default stop (waysOfWorking.defaultStop). Refused while a How far card is open,
 * when neither is there (the refusal names the default-stop question), or when the binding or the
 * settings cannot be read.
 * @param {Task[]} list the board before the move @param {string | number} issue
 * @returns {{ stop: StopId } | { error: string }} */
export function contractStop(list, issue) {
  const head = `op "flow" refused: ${issueLabel(issue)} cannot enter Contract`;
  const n = cardIssue(issue);
  if (n === undefined) return { error: `${head}: "${issue}" is not an issue. Nothing was moved.` };
  let ways;
  let card;
  try {
    ways = readWaysOfWorking(PROJECT_DIR);
    card = cardStop(list, n, howFarRepo(n), head);
  } catch (e) {
    return { error: `${head}: its How far stop cannot be read (${why(e)}). Nothing was moved.` };
  }
  if (card) return card;
  if (ways?.defaultStop) return { stop: ways.defaultStop };
  const setup = ways
    ? ""
    : " (the project has not recorded its way of working: ask the setup questions one at a time, the ask tool names the next kind; default-stop is one of them)";
  return {
    error: `${head}: the project has no default stop and the owner set no stop for this issue. Ask the owner the project's default once: the ask tool, kind "default-stop"${setup}. Only when the owner says this issue is different: kind "how-far", issue ${issueArg(n)}. Nothing was moved.`,
  };
}

/** @typedef {{ stop: StopId } | { error: string }} ContractStop */

/**
 * The stop a move asked by op "flow" saves when it enters Contract, read BEFORE the move makes any
 * side effect (a reopen on GitHub, tasks-store.js flowMove): contractStop when `op.to` is Contract
 * and the machine lets the issue enter it from where it is (a new flow, or an open one not at
 * Contract); null for any other move (the machine refuses it itself, or it enters no Contract).
 * @param {Task[]} list the board before the move @param {{ issue?: string | number, to?: string }} op
 * @returns {ContractStop | null} */
export function contractEntry(list, op) {
  const key = issueKeyOf(op.issue);
  if (!key || op.to !== "contract") return null;
  const was = stateOf(findOpenFlow(list, key));
  if (was && (was.at === "contract" || move(was, "contract").state?.at !== "contract")) return null;
  return contractStop(list, key);
}

/**
 * A move's result with the stop saved on the issue's flow when the move entered Contract (from
 * any other place, a start placed there too): `howFar` from `entry` (contractEntry, read before the
 * move), else contractStop. Its refusal replaces the result: the board `before`, nothing moved. A
 * refused move, or one that does not enter Contract, passes unchanged. The issues the move released
 * back to Contract get theirs too (savedOnRelease).
 * @param {Task[]} before the board before the move
 * @param {{ list: Task[], error?: string, info?: string }} res @param {string | number | undefined} issue
 * @param {ContractStop | null} [entry]
 * @returns {{ list: Task[], error?: string, info?: string }} */
export function savedAtContract(before, res, issue, entry) {
  const key = issueKeyOf(issue);
  if (!key || res.list === before) return res;
  const open = findOpenFlow(res.list, key);
  const now = open?.flow;
  const was = stateOf(findOpenFlow(before, key));
  if (now?.at !== "contract" || was?.at === "contract")
    return { ...res, list: savedOnRelease(before, res.list) };
  const got = entry ?? contractStop(before, key);
  if ("error" in got) return { list: before, error: got.error };
  const flow = { ...now, howFar: got.stop };
  const list = res.list.map((t) => (t === open ? { ...t, flow } : t));
  return { ...res, list: savedOnRelease(before, list) };
}

/**
 * `after` with the stop saved on each open flow the release of a waiting issue (flow-task.js
 * releaseWaitersOf: its dependency landed, or the owner removed it) returned to Contract with no
 * saved stop: contractStop, as a move into Contract saves it. A release is never refused: with no
 * card and no default (or a card still open) the flow keeps no saved stop, and the card rule of
 * issueStop applies to it.
 * `after` itself (same list) when no flow changed.
 * @param {Task[]} before the board before the write @param {Task[]} after @returns {Task[]} */
export function savedOnRelease(before, after) {
  let changed = false;
  const next = after.map((t) => {
    const f = isOpenFlow(t) ? t.flow : undefined;
    if (f?.at !== "contract" || f.howFar) return t;
    if (stateOf(before.find((b) => b.id === t.id))?.at !== WAITING_ISSUE) return t;
    const got = contractStop(after, f.issue);
    if (!("stop" in got)) return t;
    changed = true;
    return { ...t, flow: { ...f, howFar: got.stop } };
  });
  return changed ? next : after;
}
