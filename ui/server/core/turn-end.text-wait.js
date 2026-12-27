// The text wait (#153): the main turn ends on a wait written only in chat ("QUESTION —",
// "BLOCKED —", "… waits on you …") while the owner sees no card, no running agent and no blocked
// issue. The first such turn end sends the session back once with TEXT_WAIT_SENTENCE; a later one,
// before the owner's next message, makes the project status "waiting" with that line. Pure: the
// wiring is makeTurnEnd (turn-end.js), the reset on the owner's message session-client-messages.js.
import { features } from "./feature-port.js";
import { parseIssueRef, resolveIssue } from "../../lib/issue-ref.js";

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {{ repos?: string[] }} IssueScope */
/** The text wait of one session: `sent` (the send-back went out since the owner's last message)
 * and `line` (the wait's first line once it stood a second time; "" when none). The project status
 * reads `line`. @typedef {{ sent: boolean, line: string }} TextWait */

/** The fixed sentence the session is sent back with. */
export const TEXT_WAIT_SENTENCE =
  "The owner sees no card for this. Ask it with the ask tool now, make an owner task (ASYNC TODO) for a wait later, report the issue blocked with the tasks tool, or go on.";

/** A label at the start of the line: QUESTION or BLOCKED as a word, in capitals. */
const LABEL = /^(QUESTION|BLOCKED)\b/;
/** The report's NEEDS YOU line (#287), in capitals. */
const NEEDS_YOU = /^NEEDS YOU\b/;
/** Markdown marks a label line may start with (bold, heading, quote, code). */
const MARKS = /^[*_#>`\s]+/;
/** What is cut around a NEEDS YOU value: colons, dashes, bold, code, quotes, the end dot. */
const VALUE_EDGES = /^[\s:\-—*`"'“”]+|[\s.*`"'“”]+$/g;

/** Is `line` (marks stripped) a NEEDS YOU line that names something, not "nothing" or empty?
 * @param {string} line @returns {boolean} */
function needsYou(line) {
  if (!NEEDS_YOU.test(line)) return false;
  const value = line.slice("NEEDS YOU".length).replace(VALUE_EDGES, "");
  return value !== "" && value.toLowerCase() !== "nothing";
}

/**
 * The wait written in plain text in `text`: its first line when that starts with QUESTION or
 * BLOCKED or says "waits on you" (any case); else the first line starting NEEDS YOU whose value is
 * not "nothing" (#287; also inside a code fence). "" otherwise, also for an empty text.
 * @param {unknown} text @returns {string}
 */
export function textWaitLine(text) {
  const lines = (typeof text === "string" ? text : "").trim().split("\n");
  const first = (lines[0] ?? "").replace(MARKS, "").trim();
  if (LABEL.test(first) || /waits on you/i.test(first)) return first;
  return lines.map((l) => l.replace(MARKS, "").trim()).find(needsYou) ?? "";
}

/** The final text of a turn: the `result` of a success result (sdk.d.ts SDKResultSuccess).
 * @param {unknown} m @returns {string} */
export function resultText(m) {
  const r = /** @type {{ subtype?: string, result?: unknown }} */ (m);
  return r.subtype === "success" && typeof r.result === "string" ? r.result : "";
}

/** An open board card (ask, form preset or wait card: a board question not done). @param {Task} t */
const openBoardCard = (t) => t.kind === "question" && t.status !== "done";

/** The ways a line names an issue: #N or a repo key x#N (#265), "issue N" / "issue #N" (any case),
 * a GitHub issue URL. Each match is read by parseIssueRef: its group 1, else the whole match. A
 * `#N` match right after a `/` is GitHub's `owner/repo#N`: only its number N is read (as before
 * #265), never the key `repo#N`. */
const ISSUE_REFS = [/[A-Za-z0-9._-]*#(\d+)\b/g, /\bissues?\s+#?(\d+)\b/gi, /\/issues\/(\d+)\b/g];

/** The keys a line names (ISSUE_REFS). @param {string} line @returns {Set<string | undefined>} */
const namedIn = (line) =>
  new Set(
    ISSUE_REFS.flatMap((re, i) =>
      [...line.matchAll(re)].map((m) => {
        const keyed = i === 0 && line[(m.index ?? 0) - 1] !== "/";
        return parseIssueRef(keyed ? m[0] : m[1])?.key;
      }),
    ),
  );

/**
 * Is the wait `line` only about an issue at Build (#191)? It names that one issue and no other (in
 * any form of ISSUE_REFS), or it names none and that issue is the only open flow issue. A line that
 * names another issue too is not (the other may need the owner).
 * @param {string} line @param {Task[]} tasks @param {IssueScope} scope @returns {boolean} */
function aboutBuild(line, tasks, scope) {
  const flows = tasks.filter(features().tasks.isOpenFlow);
  const named = namedIn(line);
  named.delete(undefined);
  if (named.size > 1) return false;
  const [one] = named;
  const found = one ? resolveIssue(one, { board: flows, ...scope }) : undefined;
  const flow = found ? (found.ok ? found.task : undefined) : flows.length === 1 ? flows[0] : undefined; // prettier-ignore
  return flow?.flow?.at === "build";
}

/**
 * Does an open owner task (an ASYNC TODO: owner user, no kind, not done) made after `since` (ms)
 * hold the wait `line` (#287)? Its issue is one the line names, or it names no issue. A line that
 * names no issue is held only by a task with no issue.
 * @param {string} line @param {Task[]} tasks @param {number} since @returns {boolean} */
function ownerTaskHolds(line, tasks, since) {
  const named = namedIn(line);
  return tasks.some((t) => {
    if (t.owner !== "user" || t.kind || t.status === "done") return false;
    if (!(Date.parse(t.created) > since)) return false;
    return !t.issue || named.has(parseIssueRef(String(t.issue))?.key);
  });
}

/**
 * The text-wait decision at a clean main turn end that the flow nudge left alone: `{ send }` (the
 * first time since the owner's last message), `{ line }` (the send-back already went out: the wait
 * stands), or null (no text wait, or the owner has something to see or answer: a page card, a
 * board card, a running agent, a blocked issue, an owner task made since the last turn end `since`
 * (ms) about the wait's issue, ownerTaskHolds; or the wait is about an issue at Build in a project
 * built outside the hub, `buildOutside`, which waits quietly for its commit, #191).
 * `scope`: the project's repo names with own issue lists (and, tests only, the switch), so a repo
 * key the line names is read as every tool reads it (#265).
 * @param {{ text: string, tasks: Task[], pendingCards: number, runningAgents: number,
 *   sent: boolean, buildOutside?: boolean, scope?: IssueScope, since?: number }} input
 * @returns {{ send: string } | { line: string } | null}
 */
export function textWaitDecision(input) {
  const { text, tasks, pendingCards, runningAgents, sent, buildOutside } = input;
  const line = textWaitLine(text);
  if (!line || pendingCards > 0 || runningAgents > 0) return null;
  if (tasks.some(openBoardCard) || features().tasks.blockedIssues(tasks).length > 0) return null;
  if (ownerTaskHolds(line, tasks, input.since ?? Infinity)) return null;
  if (buildOutside && aboutBuild(line, tasks, input.scope ?? {})) return null;
  return sent ? { line } : { send: TEXT_WAIT_SENTENCE };
}
