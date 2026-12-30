// The waiting rows (#331): a change to CLAUDE.md, .gitignore or library entries gets no issue of its
// own. The main agent files it on the board (op "add" with `nextIssue`) as a row owned by no agent or
// chat, so no close of an agent's tasks closes it. A move of an issue to Direction or Contract names
// each waiting row of its repo, and how to close it once the change is in the contract.
// Pure list code: it never touches disk.
import { makeTask } from "./flow-task.js";
import { changeKind } from "../../../lib/setup-files.js";
import { parseIssueRef } from "../../../lib/issue-ref.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").NextIssueChange} NextIssueChange */

/** The `nextIssue` of op "add" as the tool takes it; `files` and `words`: the owner's order in the
 * chat (#334), checked by the tool (task-tool.order.js) before the store sees it.
 * @typedef {{ change?: unknown, repo?: unknown, state?: unknown, files?: unknown, words?: unknown }} NextIssueInput */

const STATES = new Set(["to do", "already changed"]);
const EXAMPLE = '{op:"add", nextIssue:{change:"CLAUDE.md — add the test command"}}';

/** The files of an order (#334): 1 to 20 paths, each one line; null when none is given; a text
 * when they are refused. @param {unknown} files @returns {string[] | string | null} */
export function orderFiles(files) {
  if (files === undefined) return null;
  const list = Array.isArray(files) ? files : [];
  const ok = list.length > 0 && list.length <= 20;
  if (!ok || list.some((f) => typeof f !== "string" || !f.trim() || /[\n\0]/.test(f)))
    return "nextIssue.files must be 1 to 20 paths of the repo's own folder, such as CLAUDE.md";
  if (
    list.some((f) =>
      String(f)
        .trim()
        .split(/[\\/]+/)
        .some((s) => s === "." || s === ".."),
    )
  )
    return "nextIssue.files: a path with a `.` or `..` step is refused; name the file as it is, such as docs/setup.md";
  return list.map((f) => String(f).trim());
}

/** The row's change, read from the input, or why it is refused. With `files` (the owner's order,
 * #334) the change may name any file of the own folder: the tool checked each file.
 * @param {NextIssueInput} given @returns {NextIssueChange | string} */
function readChange(given) {
  const change = typeof given.change === "string" ? given.change.trim() : "";
  if (!change || change.includes("\n") || change.length > 300)
    return `nextIssue.change must be one line of at most 300 characters, "<file> — <what>": ${EXAMPLE}`;
  const files = orderFiles(given.files);
  if (typeof files === "string") return files;
  const kind = changeKind(change);
  if (files ? kind === null : kind !== "setup")
    return `"${change}" is not only a change to CLAUDE.md, .gitignore or library entries: only those wait for the next issue; name the file as "<file> — <what>", and other work is an issue of its own`;
  const where = readWhere(given, files !== null);
  if (typeof where === "string") return where;
  return { change, ...where, ...(files ? { files } : {}) };
}

/** The row's repo and state, or why they are refused. An order's change is already made.
 * @param {NextIssueInput} given @param {boolean} order
 * @returns {{ repo?: string, state: NextIssueChange["state"] } | string} */
function readWhere(given, order) {
  const repo = typeof given.repo === "string" ? given.repo.trim() : "";
  if (given.repo !== undefined && (!repo || !/^[\w.-]{1,80}$/.test(repo)))
    return "nextIssue.repo must be the repo's workspace name, such as web";
  const state = given.state ?? (order ? "already changed" : "to do");
  if (typeof state !== "string" || !STATES.has(state))
    return 'nextIssue.state must be "to do" or "already changed"';
  return { ...(repo ? { repo } : {}), state: /** @type {NextIssueChange["state"]} */ (state) };
}

/** Why op "add" with `nextIssue` is refused, or undefined: the main agent only, one row per call,
 * a change only to the setup files. @param {{ op: string, nextIssue?: NextIssueInput, _by?: string, tasks?: unknown }} op
 * @returns {string | undefined} */
export function nextIssueRefusal(op) {
  if (op.nextIssue === undefined) return undefined;
  if (op.op !== "add") return `op "${op.op}" refused: \`nextIssue\` goes only with op "add"`;
  if (op._by !== "main")
    return 'op "add" refused: only the main agent files a change for the next issue';
  if (op.tasks !== undefined)
    return 'op "add" refused: `nextIssue` files one row; send it without `tasks`';
  const read = readChange(op.nextIssue);
  return typeof read === "string" ? `op "add" refused: ${read}` : undefined;
}

/** The waiting row of a checked `nextIssue` (nextIssueRefusal passed): no agent, no session.
 * @param {Task[]} list @param {NextIssueInput} given @param {string} now @returns {Task} */
export function nextIssueTask(list, given, now) {
  const ni = /** @type {NextIssueChange} */ (readChange(given));
  const where = ni.repo ? ` in ${ni.repo}` : "";
  const task = makeTask(list, { title: `For the next issue${where}: ${ni.change}` }, now);
  return { ...task, agent: undefined, nextIssue: ni };
}

/** Whether `t` is an open waiting row. @param {Task} t */
export const isWaitingRow = (t) => !!t.nextIssue && t.status !== "done";

/** The open waiting rows that join `issue`: a row with no repo joins any issue; a row with a repo
 * joins an issue of that repo, or an issue whose key names no repo.
 * @param {Task[]} list @param {string | number | undefined} issue @returns {Task[]} */
export function waitingFor(list, issue) {
  const repo = parseIssueRef(issue)?.repo;
  return list.filter(
    (t) => isWaitingRow(t) && (!t.nextIssue?.repo || !repo || t.nextIssue.repo === repo),
  );
}

/** The steps whose move names the waiting rows: the change goes into the contract. */
const JOIN_STEPS = new Set(["direction", "contract"]);

/** The lines a move of `issue` to `to` adds: each waiting row of its repo, and how to close it once
 * it is in the contract; none for another move. @param {{ op: string, issue?: string | number, to?: string }} op
 * @param {Task[]} list @returns {string | undefined} */
export function waitingLines(op, list) {
  if (op.op !== "flow" || !op.to || !JOIN_STEPS.has(op.to)) return undefined;
  const rows = waitingFor(list, op.issue);
  if (!rows.length) return undefined;
  return [
    "Waiting for the next issue, to go into this issue's contract:",
    ...rows.map((t) => `- ${t.id} ${t.nextIssue?.change} (${t.nextIssue?.state})`),
    `Once a change is in the contract, close its row: {op:"update", id:"${rows[0]?.id}", status:"done"}.`,
  ].join("\n");
}
