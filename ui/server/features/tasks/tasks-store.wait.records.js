// The record card (#333): a change of records the approved Design's DB line names waits on its own
// Yes / No card right before the write (the tasks tool's op "flow" to waiting-owner with `records`).
// It shows the number of records the trial run found, the command, its folder, the undo and the
// trial's output, with "Yes, change them" and "No"; the pick goes back to the step the issue waited
// from and saves `recordsYes` / `recordsNo` there (flow-machine.js recordsCarry). The hook's records
// gate (ui/lib/records-gate.js) reads them. Pure: the caller passes whether the project builds outside.
import { DISPLAY_NAMES } from "./flow-machine.js";
import { findOpenFlow, issueKeyOf } from "./flow-task.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { commandWords, parseDesignRecords } from "../../../lib/design-records.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
/** @typedef {NonNullable<WaitFlow["recordsAsk"]>} RecordsAsk */

/** The `to` of "Yes, change them" and "No" on a record card: the store maps each to the return to
 * the step the issue waited from (recordsPick). */
export const RECORDS_YES = "records-yes";
export const RECORDS_NO = "records-no";

/** The steps a record change may be asked from; built outside the hub, Proof only. */
const STEPS = new Set(["build", "fix", "proof"]);
const OUTSIDE_STEPS = new Set(["proof"]);
const W = "waiting-owner";

/** The record change a wait of `state` asks about, or undefined. @param {WaitFlow} state */
const askOf = (state) => (state.at === W && STEPS.has(state.from ?? "") ? state.recordsAsk : undefined); // prettier-ignore

/** The two options of a record card, or undefined when `state` is no such wait.
 * @param {WaitFlow} state @returns {import("./tasks-store.wait.js").WaitOption[] | undefined} */
export function recordsOptions(state) {
  const ask = askOf(state);
  if (!ask) return undefined;
  const step = DISPLAY_NAMES[state.from ?? ""] ?? state.from;
  return [
    { to: RECORDS_YES, label: "Yes, change them", meaning: `this exact command may run in ${ask.cwd} while the issue stays at ${step}`, upside: "The records are changed as the approved Design plans, and the issue goes on.", downside: "Real records change; if the result is wrong, the undo on this card must be run." }, // prettier-ignore
    { to: RECORDS_NO, label: "No", meaning: `this command is refused; the issue goes back to ${step}`, upside: "The records stay exactly as they are.", downside: "The issue cannot finish the part that needs this change." }, // prettier-ignore
  ];
}

/** The title and the shown text of a record card, or undefined when `state` is no such wait.
 * @param {string} key @param {WaitFlow} state
 * @returns {{ title: string, fields: { findings: string } } | undefined} */
export function recordsCard(key, state) {
  const ask = askOf(state);
  if (!ask) return undefined;
  const title = `${issueLabel(key)}: change ${ask.count} records?`;
  const findings = `Records: ${ask.count}\nCommand: ${ask.command}\nFolder: ${ask.cwd}\nUndo: ${ask.undo}\nTrial run:\n${ask.trial}`; // prettier-ignore
  return { title, fields: { findings } };
}

/** The owner's pick of "Yes, change them" / "No" (tasks-store.wait.js pickBase): the list with the
 * pick kept on the wait (`recordsAsk.said`) and the move back to the step it waited from; undefined
 * for any other pick or when the issue's open flow is no record wait.
 * @param {Task[]} list @param {{ issue: string, to: string }} pick
 * @returns {{ list: Task[], to: string } | undefined} */
export function recordsPick(list, pick) {
  if (pick.to !== RECORDS_YES && pick.to !== RECORDS_NO) return undefined;
  const key = issueKeyOf(pick.issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const state = /** @type {WaitFlow | undefined} */ (open?.flow);
  const ask = state && askOf(state);
  if (!open || !state?.from || !ask) return undefined;
  /** @type {RecordsAsk} */
  const said = { ...ask, said: pick.to === RECORDS_YES ? "yes" : "no" };
  const flow = { ...state, recordsAsk: said };
  return { list: list.map((t) => (t.id === open.id ? { ...t, flow } : t)), to: state.from };
}

/** The parts of a tool's `records`, trimmed; a part that is missing or empty is named in `missing`.
 * @param {unknown} rec @returns {{ ask: RecordsAsk, missing: string[] }} */
function recordsOf(rec) {
  const r = /** @type {Record<string, unknown> | null} */ (rec && typeof rec === "object" ? rec : null); // prettier-ignore
  const text = (/** @type {string} */ k) => (typeof r?.[k] === "string" ? String(r[k]).trim() : "");
  const count = typeof r?.count === "number" && Number.isInteger(r.count) && r.count >= 0 ? r.count : -1; // prettier-ignore
  const ask = { count, trial: text("trial"), command: text("command"), cwd: text("cwd"), undo: text("undo") }; // prettier-ignore
  const missing = Object.entries(ask)
    .filter(([, v]) => v === "" || v === -1)
    .map(([k]) => k);
  return { ask, missing };
}

/** Does op "flow" carry another card's part beside `records`?
 * @param {{ package?: unknown, adopt?: unknown, accept?: unknown }} op */
const mixed = (op) => [op.package, op.adopt, op.accept].some((v) => v !== undefined);

/** Is the move to `to` one from a step the record card opens from (Proof only built outside)?
 * @param {string | undefined} to @param {string | undefined} at @param {boolean} buildOutside */
const fromStep = (to, at, buildOutside) =>
  to === W && !!at && (buildOutside ? OUTSIDE_STEPS : STEPS).has(at);

/**
 * The `records` of op "flow" (#333), checked before the move: undefined without one; refused with
 * `package`, `adopt` or `accept`, on a move other than Build, Fix or Proof → Waiting for the owner
 * (built outside the hub: Proof only), or with a missing part; else the change the card shows.
 * @param {Task[]} list
 * @param {{ issue?: string | number, to?: string, records?: unknown, package?: unknown, adopt?: unknown, accept?: unknown }} op
 * @param {boolean} buildOutside the project builds outside the hub (project-settings.js readBuildOutside)
 * @returns {{ ask: RecordsAsk } | { error: string } | undefined}
 */
export function recordsAskOf(list, op, buildOutside) {
  if (op.records === undefined) return undefined;
  const key = issueKeyOf(op.issue);
  const at = key ? findOpenFlow(list, key)?.flow?.at : undefined;
  const head = `op "flow" refused: \`records\``;
  if (mixed(op))
    return { error: `${head} goes neither with \`package\`, \`adopt\` nor \`accept\`; nothing changed.` }; // prettier-ignore
  if (!fromStep(op.to, at, buildOutside)) {
    const from = buildOutside ? "Proof (the project builds outside the hub)" : "Build, Fix or Proof"; // prettier-ignore
    return { error: `${head} goes only with a move from ${from} to "${W}" (${issueLabel(key ?? String(op.issue))} is at ${at ?? "no open flow"}); nothing changed.` }; // prettier-ignore
  }
  const { ask, missing } = recordsOf(op.records);
  if (missing.length)
    return { error: `${head} needs count (a whole number from the trial run), trial (its output), command, cwd and undo; missing or empty: ${missing.join(", ")}. Nothing changed.` }; // prettier-ignore
  const unnamed = unnamedBy(key ? findOpenFlow(list, key)?.flow : undefined, ask.command);
  return unnamed ? { error: `${head}: ${unnamed}; nothing changed.` } : { ask };
}

/** Why the approved Design of `flow` does not name `command` as a record change (its DB line,
 * read as the records gate reads it), or null when it does. The Design names no folder.
 * @param {WaitFlow | undefined} flow @param {string} command @returns {string | null} */
function unnamedBy(flow, command) {
  if (!flow?.design?.approvedAt) return "the issue has no approved Design";
  const words = commandWords(command);
  const named = parseDesignRecords(flow.design.lines?.db).records.some((r) => {
    const d = commandWords(r.command);
    return d.length === words.length && d.every((w, i) => w === words[i]);
  });
  return named ? null : `the approved Design's DB line names no record change run as \`${command}\``; // prettier-ignore
}

/** The list with `ask` kept on the open flow of `issue` when it now waits for the owner from Build,
 * Fix or Proof (the move of op "flow" made), so its card shows it; else the same list.
 * @param {Task[]} list @param {string | number | undefined} issue @param {RecordsAsk} ask
 * @returns {Task[]} */
export function withRecordsAsk(list, issue, ask) {
  const key = issueKeyOf(issue);
  const open = key ? findOpenFlow(list, key) : undefined;
  const state = open?.flow;
  if (!open || state?.at !== W || !STEPS.has(state.from ?? "")) return list;
  return list.map((t) => (t.id === open.id ? { ...t, flow: { ...state, recordsAsk: ask } } : t));
}
