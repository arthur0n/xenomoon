// The adopt card (#221): work built outside the flow, open pull requests that cite an issue still at
// a step before Publish, is adopted on one owner card. The tasks tool's op "flow" to waiting-owner
// with `adopt: true` opens it (adoptAskOf, then withAdoptAsk): the card lists the open PRs into the
// way's target branch that cite the issue, and offers "Adopt, How far: <stop>" for each stop that
// reaches the merge, and "No" (back to the step). The pick of a stop writes How far into the issue
// body and the board's how-far answer (adoptWrite, before the move: a failed write moves nothing and
// the card stays open), then makes the move Waiting for the owner → Publish, which the machine opens
// only for that pick (flow-machine.js adoptMove) and which sets `adopted` on the flow (adoptCarry).
// The card's ask is kept in the flow state (`adoptAsk`), as tasks-store.wait.package.js keeps its own.
import { DISPLAY_NAMES } from "./flow-machine.js";
import { landingOf, makeTask } from "./flow-task.js";
import { openFlowOf } from "./tasks-store.wait.js";
import { issueStateOf, prTargetOf } from "./publish-check.js";
import { json } from "../../cli/issue-landing.js";
import { prCitedIssues } from "../../cli/issuekit-plumb.js";
import { run, verbRepos } from "../../cli/issuekit-lib.js";
import { READ_TIMEOUT_MS } from "../../cli/ci-run.js";
import { readHowFar, readableLabels } from "../../cli/how-far.js";
import { readWaysOfWorking } from "../../../lib/ways-of-working.js";
import { cardIssue } from "../../../lib/question-preset.js";
import { issueLabel, parseIssueRef } from "../../../lib/issue-ref.js";
import { loadWorkspace } from "../../../lib/workspace.js";
import { STOP_LABELS, STOP_TRADE_OFFS, stopAllows, stopRoute } from "../../../lib/stop-points.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
/** @typedef {import("./flow-machine.js").AdoptAsk} AdoptAsk */
/** @typedef {import("./publish-check.js").PublishDeps} PublishDeps */
/** @typedef {import("./flow-task.js").ProjectRules} ProjectRules */
/** @typedef {import("../../../lib/stop-points.js").StopId} StopId */
/** @typedef {import("../../cli/issuekit-lib.js").VerbRepos} VerbRepos */

const W = "waiting-owner";
/** The `to` of "Adopt, How far: <stop>" is this prefix and the stop id (adoptPick maps it). */
const ADOPT = "adopt-";
/** The steps an adopt card may be opened from: every step before Publish. */
const STEPS = new Set(["screening", "direction", "triage", "contract", "design", "plan", "build", "review", "fix", "commit"]); // prettier-ignore

/** The adopt ask a wait of `state` shows, or undefined. @param {WaitFlow} state */
const askOf = (state) => (state.at === W && STEPS.has(state.from ?? "") ? state.adoptAsk : undefined); // prettier-ignore

/** The label of a stop id. @param {string} stop */
const labelOf = (stop) => STOP_LABELS[/** @type {StopId} */ (stop)] ?? stop;

/** The options of an adopt card, or undefined when `state` is no such wait: one "Adopt, How far:
 * <stop>" per stop of the ask, each naming where the move lands under `rules` (landingOf) and what
 * adopting and that stop give and cost (#350), and "No".
 * @param {WaitFlow} state @param {ProjectRules} [rules]
 * @returns {import("./tasks-store.wait.js").WaitOption[] | undefined} */
export function adoptOptions(state, rules = {}) {
  const ask = askOf(state);
  if (!ask) return undefined;
  const step = DISPLAY_NAMES[state.from ?? ""] ?? state.from;
  const prs = ask.prs.map((p) => `#${p.number}`).join(", ");
  const adopt = ask.stops.map((stop) => {
    // Under the stop the pick sets (adoptWrite writes it before the move reads the rules).
    /** @type {WaitFlow} */
    const picked = { ...state, adoptAsk: { ...ask, said: stop } };
    const lands = landingOf(picked, "publish", { ...rules, stop });
    const meaning = `How far becomes "${labelOf(stop)}" in the issue and on the board; the issue goes to ${DISPLAY_NAMES[lands] ?? lands} with ${prs}`; // prettier-ignore
    const { upside, downside } = STOP_TRADE_OFFS[/** @type {StopId} */ (stop)];
    return {
      to: `${ADOPT}${stop}`,
      label: `Adopt, How far: ${labelOf(stop)}`,
      meaning,
      upside: `Nothing is built twice. ${upside}`,
      downside: `The steps before Publish are skipped. ${downside}`,
    };
  });
  const no = { to: state.from ?? "", label: "No", meaning: `nothing is adopted; the issue goes back to ${step}`, upside: "The issue keeps its own steps, with every check they make.", downside: "The same work can be built a second time beside the open pull requests." }; // prettier-ignore
  return [...adopt, no];
}

/** The title and the shown text of an adopt card, or undefined when `state` is no such wait.
 * @param {string} key @param {WaitFlow} state
 * @returns {{ title: string, fields: { findings: string } } | undefined} */
export function adoptCard(key, state) {
  const ask = askOf(state);
  if (!ask) return undefined;
  const step = DISPLAY_NAMES[state.from ?? ""] ?? state.from;
  const title = `${issueLabel(key)} has open pull requests into ${ask.target} that cite it (from ${step}). Adopt them and go to Publish?`; // prettier-ignore
  const lines = ask.prs.map((p) => `#${p.number} ${p.title} (${p.headRefName})`);
  return { title, fields: { findings: `Open pull requests into ${ask.target}:\n${lines.join("\n")}` } }; // prettier-ignore
}

/** The owner's pick of "Adopt, How far: <stop>" (tasks-store.wait.js pickBase): the list with the
 * stop kept on the wait (`adoptAsk.said`) and the move to Publish; undefined for any other pick or
 * when the issue's open flow is no adopt wait offering that stop.
 * @param {Task[]} list @param {{ issue: string, to: string }} pick
 * @returns {{ list: Task[], to: string } | undefined} */
export function adoptPick(list, pick) {
  if (!pick.to.startsWith(ADOPT)) return undefined;
  const { open, state } = openFlowOf(list, pick.issue);
  const ask = state ? askOf(state) : undefined;
  const stop = pick.to.slice(ADOPT.length);
  if (!open || !state || !ask?.stops.includes(stop)) return undefined;
  const flow = { ...state, adoptAsk: { ...ask, said: stop } };
  return { list: list.map((t) => (t.id === open.id ? { ...t, flow } : t)), to: "publish" };
}

/** The readers of the adopt check: gh (stdout, throws on failure), the way and the workspace.
 * @param {PublishDeps} deps */
function readersOf(deps) {
  const slice = () => READ_TIMEOUT_MS;
  return {
    gh: (/** @type {string[]} */ a) =>
      deps.gh ? deps.gh(a, slice) : (deps.run ?? run)("gh", a, { timeout: slice() }).out,
    ways: (/** @type {string} */ dir) =>
      deps.ways ? deps.ways(dir, slice) : readWaysOfWorking(dir),
    workspace: deps.workspace ?? loadWorkspace,
    /** @param {string} dir @returns {VerbRepos} */
    repos: (dir) => {
      const r = deps.repo ? deps.repo(dir, slice) : verbRepos({}, dir, "");
      return typeof r === "string" ? { code: r, issues: r, form: "hash" } : r;
    },
  };
}

/** The open pull requests into `base` of the code repo `repo` that cite issue `n` (the `Refs #N` /
 * `(#N)` reader of `issuekit pr merge`, prCitedIssues, in the project's `form`), lowest number
 * first. Throws when gh fails or does not answer a list.
 * @param {(a: string[]) => string} gh @param {string} repo @param {string} n @param {string} base
 * @param {VerbRepos["form"]} form @returns {AdoptAsk["prs"]} */
export function citingOpenPrs(gh, repo, n, base, form) {
  const args = ["pr", "list", "-R", repo, "--state", "open", "--base", base, "--search", `${n} in:title,body`, "--limit", "100", "--json", "number,title,body,baseRefName,headRefName"]; // prettier-ignore
  const v = /** @type {unknown} */ (json(gh(args)));
  if (!Array.isArray(v)) throw new Error("gh did not answer a list");
  /** @type {{ number?: number, title?: string, body?: string, baseRefName?: string, headRefName?: string }[]} */
  const rows = v;
  return rows
    .filter(
      (p) => p.baseRefName === base && prCitedIssues(p.title ?? "", p.body ?? "", form).includes(n),
    ) // prettier-ignore
    .map((p) => ({
      number: Number(p.number),
      title: p.title ?? "",
      headRefName: p.headRefName ?? "",
    })) // prettier-ignore
    .sort((a, b) => a.number - b.number);
}

/** An adopted pull request as `gh pr view <n> --json` answers it (ADOPTED_FIELDS), `number` set.
 * @typedef {{ number: number, state?: unknown, title?: unknown, body?: unknown, isDraft?: unknown,
 *   isCrossRepository?: unknown, baseRefName?: unknown, headRefName?: unknown, headRefOid?: unknown,
 *   mergeCommit?: unknown, mergedAt?: unknown }} AdoptedPr */

const ADOPTED_FIELDS = "number,title,body,state,isDraft,isCrossRepository,baseRefName,headRefName,headRefOid,mergeCommit,mergedAt"; // prettier-ignore

/** The pull requests `approved` of an adopted issue `key` (#221: the flow's `adopted`, the ones the
 * owner saw on the adopt card), each read by its number on the project's code repo (so one
 * retargeted, merged or closed since is still read), lowest number first, with the way's target
 * branch; `opts.citing` adds the open pull requests citing the issue now (citingOpenPrs), for the
 * sentence on those not on the card. The one read of the publish tool and the Publish exit check.
 * Throws when a read fails or the way has no pull request.
 * @param {string} key @param {string} projectDir @param {readonly number[]} approved
 * @param {PublishDeps} [deps] @param {{ citing?: boolean }} [opts]
 * @returns {{ target: string, repo: string, prs: AdoptedPr[], citing?: AdoptAsk["prs"] }} */
export function adoptedPrs(key, projectDir, approved, deps = {}, opts = {}) {
  const io = readersOf(deps);
  const ways = io.ways(projectDir);
  const target = ways ? prTargetOf(ways) : null;
  if (!target) throw new Error(`the way of working of ${projectDir} has no pull request`);
  const repos = io.repos(projectDir);
  const prs = [...approved]
    .sort((a, b) => a - b)
    .map((n) => {
      const v = /** @type {unknown} */ (json(io.gh(["pr", "view", String(n), "-R", repos.code, "--json", ADOPTED_FIELDS]))); // prettier-ignore
      if (!v || typeof v !== "object") throw new Error(`gh did not answer pull request #${n}`);
      return { ...v, number: n };
    });
  const citing = opts.citing ? { citing: citingOpenPrs(io.gh, repos.code, key, target, repos.form) } : {}; // prettier-ignore
  return { target, repo: repos.code, prs, ...citing };
}

/**
 * The `adopt` of op "flow" (#221), checked before the move: undefined without `adopt: true`;
 * refused, with why and what to do, on a move other than a step before Publish → Waiting for the
 * owner, in a workspace of 2 or more repos, on the push-to-main way (or none recorded), and when no
 * open pull request into the way's target branch cites the issue; else the card's ask.
 * @param {Task[]} list @param {{ issue?: string | number, to?: string, adopt?: unknown }} op
 * @param {string} projectDir @param {PublishDeps} [deps]
 * @returns {{ ask: AdoptAsk } | { error: string } | undefined}
 */
export function adoptAskOf(list, op, projectDir, deps = {}) {
  if (op.adopt !== true) return undefined;
  const { key, state } = openFlowOf(list, op.issue ?? "");
  const head = `op "flow" refused: \`adopt\``;
  if (op.to !== W || !key || !state || !STEPS.has(state.at))
    return { error: `${head} goes only with a move from a step before Publish (Screening to Commit) to "${W}" (${issueLabel(key ?? op.issue ?? "")} is at ${state?.at ?? "no open flow"}); nothing changed.` }; // prettier-ignore
  try {
    return readAsk(key, projectDir, readersOf(deps), head);
  } catch (e) {
    return { error: `${head}: the open pull requests of ${issueLabel(key)} cannot be read: ${e instanceof Error ? e.message : String(e)}; nothing changed.` }; // prettier-ignore
  }
}

/** The ask of issue `key` read now, or the refusal (adoptAskOf).
 * @param {string} key @param {string} projectDir @param {ReturnType<typeof readersOf>} io
 * @param {string} head @returns {{ ask: AdoptAsk } | { error: string }} */
function readAsk(key, projectDir, io, head) {
  if ((io.workspace(projectDir)?.repos.length ?? 0) >= 2)
    return { error: `${head} works only in a project of one repo, and this workspace has 2 or more; move the issue by hand or merge its pull requests in their repos; nothing changed.` }; // prettier-ignore
  const ways = io.ways(projectDir);
  const target = ways ? prTargetOf(ways) : null;
  if (!ways || !target)
    return { error: `${head} needs a pull-request way of working, and this project ${ways ? "pushes to main" : "has not recorded its way"}: there is no pull request to adopt; move the issue by its steps; nothing changed.` }; // prettier-ignore
  const repos = io.repos(projectDir);
  const prs = citingOpenPrs(io.gh, repos.code, key, target, repos.form);
  if (!prs.length)
    return { error: `${head} needs an open pull request into ${target} that cites ${issueLabel(key)}, and ${repos.code} has none; open one that cites the issue, or move the issue by its steps; nothing changed.` }; // prettier-ignore
  const stops = stopRoute(ways).filter((s) => stopAllows(s, "merge", ways));
  return { ask: { target, prs, stops } };
}

/** The list with `ask` kept on the open flow of `issue` when it now waits for the owner from a step
 * before Publish (the move of op "flow" made), so its card shows it; else the same list.
 * @param {Task[]} list @param {string | number | undefined} issue @param {AdoptAsk} ask
 * @returns {Task[]} */
export function withAdoptAsk(list, issue, ask) {
  const { open, state } = openFlowOf(list, issue ?? "");
  if (!open || state?.at !== W || !STEPS.has(state.from ?? "")) return list;
  return list.map((t) => (t.id === open.id ? { ...t, flow: { ...state, adoptAsk: ask } } : t));
}

/** The How far line the adopt pick writes. @param {string} label */
const howFarLine = (label) => `How far: ${label}, as the owner confirmed`;

/** `body` with each How far line the reader reads (readableLabels: a line inside a code fence is
 * not read, so it is not touched) saying `label`. @param {unknown} body @param {string} label
 * @returns {string} */
export function withHowFar(body, label) {
  const text = typeof body === "string" ? body : "";
  const at = new Set(readableLabels(text).map((l) => l.index));
  return text.split(/\r?\n/).map((l, i) => (at.has(i) ? howFarLine(label) : l)).join("\n"); // prettier-ignore
}

/** The new body of the adopt pick, verified: withHowFar, and when that does not read as `stop`
 * (no readable line, say) one plain How far line added at the end; still not `stop`: throws, so
 * nothing is written. @param {unknown} body @param {string} stop @param {string} label
 * @returns {string} */
function verifiedHowFar(body, stop, label) {
  const next = withHowFar(body, label);
  if (readHowFar(next) === stop) return next;
  const added = next.trim() ? `${next.trimEnd()}\n\n${howFarLine(label)}\n` : `${howFarLine(label)}\n`; // prettier-ignore
  if (readHowFar(added) === stop) return added;
  throw new Error(`the body would not read as "How far: ${label}", even with a line added at its end (an open code fence there?); nothing was written`); // prettier-ignore
}

/**
 * The adopt pick's writes, before its move (tasks-store.js pickMove): How far into the issue body
 * (`gh issue edit --body`, on the issues repo issueStateOf reads) and the board's how-far answer (an
 * answered `how-far` question) and the flow's saved stop (#278, `howFar`), both of which
 * flow-objective.js issueStop reads. The list unchanged when
 * the flow holds no picked adopt ask; `error` when a read or the write fails (nothing is moved).
 * @param {Task[]} list the board with the pick kept (adoptPick) @param {string} issue
 * @param {string} now @param {string} projectDir @param {PublishDeps} [deps]
 * @returns {{ list: Task[] } | { error: string }} */
export function adoptWrite(list, issue, now, projectDir, deps = {}) {
  const { key, open, state } = openFlowOf(list, issue);
  const stop = state ? askOf(state)?.said : undefined;
  if (!key || !stop) return { list };
  const label = labelOf(stop);
  try {
    // A repo key (#265) is read and written at its home (issueStateOf's repo), by its number.
    const { repo, body } = issueStateOf(key, projectDir, deps, { body: true });
    const next = verifiedHowFar(body, stop, label);
    const n = parseIssueRef(key)?.number ?? key;
    readersOf(deps).gh(["issue", "edit", n, "-R", repo, "--body", next]);
    const spec = { title: `How far for ${issueLabel(key)}?`, owner: "user", status: "done", kind: /** @type {const} */ ("question"), answer: label, note: "Set by the owner's pick on the adopt card." }; // prettier-ignore
    const answer = { ...makeTask(list, spec, now), preset: /** @type {const} */ ("how-far"), repo, issue: cardIssue(key) }; // prettier-ignore
    // The flow's saved stop (#278) follows the pick, so issueStop reads the same stop.
    const saved = /** @type {import("../../../lib/stop-points.js").StopId} */ (stop);
    const kept = list.map((t) => (t.id === open?.id && t.flow ? { ...t, flow: { ...t.flow, howFar: saved } } : t)); // prettier-ignore
    return { list: [...kept, answer] };
  } catch (e) {
    return { error: `How far "${label}" could not be written into issue ${issueLabel(key)}: ${e instanceof Error ? e.message : String(e)}` }; // prettier-ignore
  }
}
