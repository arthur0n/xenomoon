// The wait card of a package change (#179): a worker's package change the approved Design does not
// name opens it (the tasks tool's op "flow" to waiting-owner with `package`). It shows the command,
// why it does not match and the Design's External line (packageGate, the rule the gates use), with
// two options, "Yes, run it" and "No"; the pick goes back to the step the issue waited from and
// saves `packageYes` / `packageNo` there (flow-machine.js packageCarry). Pure but for packageAskOf.
import { DISPLAY_NAMES } from "./flow-machine.js";
import { findOpenFlow, issueKeyOf } from "./flow-task.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { packageGate, packageShown } from "../../../lib/package-gate.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
/** @typedef {NonNullable<WaitFlow["packageAsk"]>} PackageAsk */

/** The `to` of "Yes, run it" and "No" on a package wait card: the store maps each to the return
 * to the step the issue waited from (packagePick). */
export const PACKAGE_YES = "package-yes";
export const PACKAGE_NO = "package-no";

/** The steps a package change may be asked from. */
const STEPS = new Set(["build", "fix"]);
const W = "waiting-owner";

/** The package change a wait of `state` asks about, or undefined. @param {WaitFlow} state */
const askOf = (state) => (state.at === W && STEPS.has(state.from ?? "") ? state.packageAsk : undefined); // prettier-ignore

/** The two options of a package wait card, or undefined when `state` is no such wait.
 * @param {WaitFlow} state @returns {import("./tasks-store.wait.js").WaitOption[] | undefined} */
export function packageOptions(state) {
  const ask = askOf(state);
  if (!ask) return undefined;
  const step = DISPLAY_NAMES[state.from ?? ""] ?? state.from;
  return [
    { to: PACKAGE_YES, label: "Yes, run it", meaning: `this exact command may run in ${ask.cwd} while the issue stays at ${step}`, upside: "The work goes on at once with the package change it asks for.", downside: "The project's packages change in a way nobody looked at in the approved Design." }, // prettier-ignore
    { to: PACKAGE_NO, label: "No", meaning: `this command is refused; the issue goes back to ${step}`, upside: "The project's packages stay as the approved Design has them.", downside: "The agent must find another way, which can take longer or stop the issue again." }, // prettier-ignore
  ];
}

/** The title and the shown text of a package wait card, or undefined when `state` is no such wait.
 * @param {string} key @param {WaitFlow} state
 * @returns {{ title: string, fields: { findings: string } } | undefined} */
export function packageCard(key, state) {
  const ask = askOf(state);
  if (!ask) return undefined;
  const step = DISPLAY_NAMES[state.from ?? ""] ?? state.from;
  const title = `${issueLabel(key)} asks for a package change the approved Design does not name (from ${step}). Run it?`; // prettier-ignore
  return { title, fields: { findings: `${packageShown(ask.command, ask)}\nFolder: ${ask.cwd}` } };
}

/** The owner's pick of "Yes, run it" / "No" (tasks-store.wait.js pickBase): the list with the pick
 * kept on the wait (`packageAsk.said`) and the move back to the step it waited from; undefined for
 * any other pick or when the issue's open flow is no package wait.
 * @param {Task[]} list @param {{ issue: string, to: string }} pick
 * @returns {{ list: Task[], to: string } | undefined} */
export function packagePick(list, pick) {
  if (pick.to !== PACKAGE_YES && pick.to !== PACKAGE_NO) return undefined;
  const key = issueKeyOf(pick.issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const state = /** @type {WaitFlow | undefined} */ (open?.flow);
  const ask = state && askOf(state);
  if (!open || !state?.from || !ask) return undefined;
  /** @type {PackageAsk} */
  const said = { ...ask, said: pick.to === PACKAGE_YES ? "yes" : "no" };
  const flow = { ...state, packageAsk: said };
  return { list: list.map((t) => (t.id === open.id ? { ...t, flow } : t)), to: state.from };
}

/** The command and folder of a tool's `package`, trimmed; "" for one that is not a string.
 * @param {unknown} pkg @returns {{ command: string, cwd: string }} */
function packageOf(pkg) {
  const p = /** @type {{ command?: unknown, cwd?: unknown } | null} */ (pkg);
  const text = (/** @type {unknown} */ v) => (typeof v === "string" ? v.trim() : "");
  return { command: text(p?.command), cwd: text(p?.cwd) };
}

/**
 * The `package` of op "flow" (#179), checked before the move: undefined without one; refused on a
 * move other than Build or Fix → Waiting for the owner, or with an empty command or folder; else
 * the change with why it does not match and the External line, read NOW (at the step) by the
 * gates' own rule (packageGate, the board of `projectDir`).
 * @param {Task[]} list @param {{ issue?: string | number, to?: string, package?: unknown }} op
 * @param {string} projectDir
 * @returns {{ ask: PackageAsk } | { error: string } | undefined}
 */
export function packageAskOf(list, op, projectDir) {
  if (op.package === undefined) return undefined;
  const { command, cwd } = packageOf(op.package);
  const key = issueKeyOf(op.issue);
  const at = key ? findOpenFlow(list, key)?.flow?.at : undefined;
  const head = `op "flow" refused: \`package\``;
  if (op.to !== W || !at || !STEPS.has(at))
    return { error: `${head} goes only with a move from Build or Fix to "${W}" (${issueLabel(key ?? String(op.issue))} is at ${at ?? "no open flow"}); nothing changed.` }; // prettier-ignore
  if (!command || !cwd)
    return { error: `${head} needs the exact \`command\` and its folder \`cwd\`, both not empty; nothing changed.` }; // prettier-ignore
  const v = packageGate(command, { installDir: cwd, projectDir });
  const shown = v.allow
    ? { why: "The approved Design names this change; it runs with no question.", external: "(names it)" } // prettier-ignore
    : { why: v.why, external: v.external };
  return { ask: { command, cwd, ...shown } };
}

/** The list with `ask` kept on the open flow of `issue` when it now waits for the owner from Build
 * or Fix (the move of op "flow" made), so its card shows it; else the same list.
 * @param {Task[]} list @param {string | number | undefined} issue @param {PackageAsk} ask
 * @returns {Task[]} */
export function withPackageAsk(list, issue, ask) {
  const key = issueKeyOf(issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const state = open?.flow;
  if (!open || state?.at !== W || !STEPS.has(state.from ?? "")) return list;
  return list.map((t) => (t.id === open.id ? { ...t, flow: { ...state, packageAsk: ask } } : t));
}
