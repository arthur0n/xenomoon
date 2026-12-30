// The library tool's hold (#76 tech design 6-7): a client `new` for an issue whose flow is open but
// has no change folder yet is checked as a direct write is, then stored on that flow (`held`) through
// the store's flow writer and broadcast; `land` writes it into the change folder at Build.
import { folderIssue, resolveIssue } from "../../lib/issue-ref.js";
import { holdRecord } from "../features/tasks/flow-task.library.js";
import { heldLandRecord, rendered } from "../features/library/land.js";

/** @typedef {import("../../lib/types.js").HeldRecord} HeldRecord */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../lib/types.js").Task} Task */
/**
 * @typedef {object} HoldDeps
 * @property {() => Task[]} [readTasks]  the task board
 * @property {(issue: string, fn: (flow: FlowState) => { state?: FlowState, error?: string }) =>
 *   { state: FlowState, list: Task[] } | { error: string }} [writeFlow]  the store's flow writer (writeFlowRecord)
 * @property {(list: Task[]) => void} [broadcast]  the board to the browser after a hold
 * @property {() => boolean} [buildOutside]  the project is built outside the hub (#294)
 * @property {(issue: string) => string | null} [postRecords]  after a hold: post the issue's record
 *   comments (record-comments.js postRecordComments), the result line or null
 */

/** The `issue` of a library input read against the board (#265, resolveIssue); null when none is
 * given. `repos`: the project's repo names (resolveIssue's), when given.
 * @param {string | number | undefined} raw
 * @param {{ readTasks?: () => Task[], repos?: () => string[] }} deps
 * @returns {import("../../lib/issue-ref.js").IssueResolution | null} */
export function libraryIssue(raw, deps) {
  if (raw === undefined || raw === "") return null;
  return resolveIssue(raw, { board: deps.readTasks?.() ?? [], repos: deps.repos?.() ?? [] });
}

/** The change folder of the input's issue (null: no issue, not an issue number, or no folder), or
 * the refusal of an issue the board cannot name (two open flows with its number, a repo key outside
 * a multi-repo project). A repo key `x#12` (#265) is passed as it is: its folder is `<checkout>-x-12`, named
 * as its branch (`issueNamePart`); a bare key as its number, as before.
 * @param {string | number | undefined} raw
 * @param {{ readTasks?: () => Task[], repos?: () => string[],
 *   changeDirFor: (issue: string | number) => string | null }} deps
 * @returns {{ changeDir: string | null } | { refused: string }} */
export function issueChangeDir(raw, deps) {
  const r = libraryIssue(raw, deps);
  if (r && !r.ok && r.reason !== "not-an-issue") return { refused: r.error };
  if (!r?.ok) return { changeDir: null };
  return { changeDir: deps.changeDirFor(folderIssue(r.key)) };
}

/** The refusal of a client record with no issue whose flow is open. @param {string} why */
const noIssue = (why) =>
  `${why}, and a client record is written only into its issue's change folder: give \`issue\`, the issue the record belongs to (its flow open), or give audience \`internal\`. With no real issue open, open none for it: the entry waits for the next issue (the tasks tool, op "add" with \`nextIssue\`)`;

/**
 * The complete record of a `new` input. @param {import("./library-tool.js").LibraryInput} i
 * @param {string | undefined} by @returns {HeldRecord}
 */
function heldOf(i, by) {
  /** @type {HeldRecord["sections"]} */
  const sections = {};
  for (const k of /** @type {const} */ (["why", "context", "rejected", "consequences"]))
    if (i[k] !== undefined) sections[k] = i[k];
  /** @type {HeldRecord} */
  const rec = {
    kind: /** @type {HeldRecord["kind"]} */ (i.kind),
    slug: String(i.slug),
    description: String(i.description),
    sections,
  };
  if (i.title !== undefined) rec.title = i.title;
  if (i.status !== undefined) rec.status = i.status;
  if (i.tags !== undefined) rec.tags = i.tags;
  if (by !== undefined) rec.by = by;
  if (i.repo) rec.repo = i.repo;
  return rec;
}

/**
 * Hold a checked client `new` on its issue's open flow, or the refusal. The input's kind and
 * content are already checked by the caller; the record text is checked here by rendering it
 * as `land` will write it.
 * @param {import("./library-tool.js").LibraryInput} input @param {HoldDeps} deps
 * @param {string | undefined} by  the caller, as a direct write stamps it
 * @returns {{ text: string } | { refused: string }}
 */
export function holdAction(input, deps, by) {
  const r = libraryIssue(input.issue, deps);
  if (!r || (!r.ok && r.reason === "not-an-issue")) return { refused: noIssue("no `issue` is given") }; // prettier-ignore
  if (!deps.readTasks || !deps.writeFlow)
    return { refused: "a client record needs its issue's change folder, and this session has no task board to hold it on" }; // prettier-ignore
  if (!r.ok) return { refused: r.error };
  const issue = r.key;
  if (!r.task) return { refused: noIssue(`issue ${issue} has no open flow and no change folder`) };
  const rec = heldOf(input, by);
  try {
    rendered(heldLandRecord(rec), issue);
  } catch (e) {
    return { refused: e instanceof Error ? e.message : String(e) };
  }
  let replaced = false;
  const res = deps.writeFlow(issue, (flow) => {
    const held = holdRecord(flow, rec);
    replaced = held.replaced;
    return held;
  });
  if ("error" in res) return { refused: res.error };
  deps.broadcast?.(res.list);
  const again = replaced ? `, replacing the record held as ${rec.kind}/${rec.slug}` : "";
  return { text: `Held on issue ${issue}${again}: ${afterHold(issue, deps)}` };
}

/** What happens to a held record next. Built outside the hub (#294): it goes to the builder as
 * its own issue comment, posted now. @param {string} issue @param {HoldDeps} deps */
function afterHold(issue, deps) {
  if (!deps.buildOutside?.()) return "it is written into the change folder when Build runs land.";
  const posted = deps.postRecords?.(issue);
  return `the outside builder commits it from its issue comment.${posted ? `\n${posted}` : ""}`;
}
