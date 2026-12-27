// The design attack's link to the board (#113): the codex tool (codex-tool.js) calls
// attackStart BEFORE anything spawns, designAttackNote AFTER the run and attackEnd in a `finally`
// (the pin ties the save to the Design that was attacked; #113 fix round 1). The Design under
// attack is the approved one on the board, rendered as on the issue (#235): never a text an agent
// sends. The findings saved on the issue's flow task are read from Codex's own full text (the
// parked file's content), never from an agent's copy. Writes go through tasks-store.js
// (writeFlowRecord) only. This file must not import codex-tool.js (no import cycle).
import { renderDesign } from "../../lib/issue-texts.js";
import { findingKind, parseDesignFindings } from "../integrations/codex/design-findings.js";
import { saveAttack } from "../features/tasks/design-record.js";
import { fromLegacyTitle } from "../features/tasks/flow-machine.js";
import { issueArg, issueLabel, parseIssueRef } from "../../lib/issue-ref.js";
import { resolveToolIssue } from "./issue-ctx.js";
import { findOpenFlow } from "../features/tasks/flow-task.js";
import { readTasks, writeFlowRecord } from "../features/tasks/tasks-store.js";

/** @typedef {import("../../lib/types.js").DesignFinding} DesignFinding */
/** What one run attacks: the issue, its open flow task's id, the Design's approval time, its
 * number of slices and its text (`design`: the Design comment's text, `renderDesign`, so an
 * internal decision to keep shows only as a count), all read in the same step as `approvedAt`.
 * @typedef {{ key: string, taskId: string, approvedAt: string, slices: number, design: string }} AttackPin */

const NOTHING_RUN = "Nothing was run.";
/** Issues with a design attack in flight (this process). Added by attackStart, removed by
 * attackEnd in the codex tool's `finally`, whatever the run's outcome. @type {Set<string>} */
const RUNNING = new Set();

/** Whether a call names an issue: a number, or a string that is not blank.
 * @param {unknown} issue @returns {boolean} */
export const hasIssue = (issue) =>
  issue != null && (typeof issue !== "string" || issue.trim() !== "");

/** @param {number} n */
const findingsWord = (n) => `${n} finding${n === 1 ? "" : "s"}`;

/**
 * Why a call cannot run (a string), or the pin of what it attacks; null for a call without
 * `issue`. `kind:"adversarial-review"` with `issue` is the design attack (#235): it attacks the
 * approved Design of that issue on the board; without `issue` it is a code review. Checked before
 * Codex runs, so a paid run never starts when its result could not be saved. A pin marks the issue
 * as running: the caller must hand it to attackEnd when the run ends. The codex tool does not call
 * it for "pr-review" or "audit", which read `issue` themselves (#155).
 * @param {string} kind @param {{ issue?: string | number }} input
 * @returns {string | AttackPin | null}
 */
export function attackStart(kind, input) {
  const { issue } = input;
  if (!hasIssue(issue)) return null;
  if (kind !== "adversarial-review")
    return (
      'issue is read only by a design attack (kind:"adversarial-review" with issue), by ' +
      'kind:"pr-review" and by kind:"audit". ' +
      `${NOTHING_RUN} Call again with one of those kinds, or without issue.`
    );
  const r = resolveToolIssue(issue);
  if (!r.ok)
    return r.reason === "not-an-issue"
      ? `issue "${issue}" is not an issue number. ${NOTHING_RUN} Pass e.g. issue:84.`
      : `design attack refused: ${r.error} ${NOTHING_RUN}`;
  const { key } = r;
  if (RUNNING.has(key))
    return `a design attack on ${issueLabel(key)} is already running. ${NOTHING_RUN}`;
  const pin = pinOf(key);
  if (typeof pin === "string") return pin;
  RUNNING.add(key);
  return pin;
}

/** The run of `pin` ended (any outcome): the issue may be attacked again.
 * @param {string | AttackPin | null} pin */
export function attackEnd(pin) {
  if (pin && typeof pin === "object") RUNNING.delete(pin.key);
}

/** The open flow task of `key` and its flow state, as writeFlowRecord reads them.
 * @param {string} key */
function openFlowOf(key) {
  const open = findOpenFlow(readTasks(), key);
  return { open, flow: open && (open.flow ?? fromLegacyTitle(open.title)) };
}

/** The pin of issue `key`'s approved, not yet attacked Design, or why there is none.
 * @param {string} key @returns {string | AttackPin} */
function pinOf(key) {
  const { open, flow } = openFlowOf(key);
  if (!open || !flow)
    return (
      `${issueLabel(key)} has no open flow task: start the flow of the issue first, with the tasks tool ` +
      `op "flow" ({op:"flow", issue:${issueArg(key)}}). ${NOTHING_RUN}`
    );
  if (flow.at !== "design")
    return (
      `${issueLabel(key)} is at "${flow.at}", not "design": a Design is attacked only at the Design step. ` +
      `Move the issue to Design first ({op:"flow", issue:${issueArg(key)}, to:"design"}). ${NOTHING_RUN}`
    );
  if (!flow.design)
    return (
      `${issueLabel(key)} has no approved Design: show the Design to the owner with \`mcp__ui__design\` ` +
      `first and get the approval, then attack it. ${NOTHING_RUN}`
    );
  if (flow.attack)
    return (
      `the Design of ${issueLabel(key)} was already attacked (${findingsWord(flow.attack.findings.length)}): ` +
      `show them with \`mcp__ui__design\`, op \`findings\`. ${NOTHING_RUN}`
    );
  return {
    key,
    taskId: open.id,
    approvedAt: flow.design.approvedAt,
    slices: flow.design.slices.length,
    // The Design comment as published: headed with the issue's own number (#286).
    design: renderDesign(flow.design, { issue: parseIssueRef(key)?.number ?? key }),
  };
}

/** Whether the open flow task of the pinned issue is still the one attacked, with the same
 * approval. @param {AttackPin} pin @returns {boolean} */
function stillPinned(pin) {
  const { open, flow } = openFlowOf(pin.key);
  return open?.id === pin.taskId && flow?.design?.approvedAt === pin.approvedAt;
}

/** Severity counts in the receipt's order. @param {DesignFinding[]} findings */
function tally(findings) {
  const n = (/** @type {string} */ s) => findings.filter((f) => f.severity === s).length;
  return `${n("P0")} P0, ${n("P1")} P1, ${n("P2")} P2, ${n("P3")} P3`;
}

/** Who keeps or drops each side's findings (#123, Tech design line 4). */
const SIDES = /** @type {const} */ ([
  ["tech", "senior-analyst"],
  ["business", "product-owner"],
]);

/**
 * The ids per side and one dispatch line per side that has findings, for saved `findings`
 * (at least one). @param {DesignFinding[]} findings @returns {string[]}
 */
function dispatchLines(findings) {
  const sides = SIDES.map(([kind, agent]) => ({
    kind,
    agent,
    ids: findings.filter((f) => findingKind(f) === kind).map((f) => f.id),
  })).filter((s) => s.ids.length > 0);
  return [
    sides.map((s) => `${s.kind}: ${s.ids.join(", ")}`).join(" · "),
    "Dispatch now, all started at the same time by the orchestrator (it only forwards):",
    ...sides.map(
      (s) =>
        `- ${s.kind} findings ${s.ids.join(", ")} → the ${s.agent}: keep or drop each of them ` +
        'with mcp__ui__design, op "drop" (a reason and the finding\'s title, findingTitle, for each drop; op "undrop" brings one back).',
    ),
    'Then show the owner the findings not dropped with mcp__ui__design, op "findings".',
  ];
}

/**
 * Parse Codex's FULL design-attack text and save its findings on the issue's flow task.
 * @param {string | number} issue @param {string} prose the full text (as parked in `file`)
 * @param {string} file the parked file @param {string} now ISO time
 * @param {AttackPin} [pin] when given, saved only while the issue's open flow task still has the
 *   pinned task id and approval time (both read in the same synchronous step as the write)
 * @param {string} [reviewer] the Claude reviewer that attacked (#272); absent: Codex did
 * @returns {string} the note for the receipt: one line, plus the ids per side and the dispatch
 *   lines when findings were saved
 */
export function saveDesignAttack(issue, prose, file, now, pin, reviewer) {
  if (pin && !stillPinned(pin))
    return (
      `design attack NOT saved for ${issueLabel(issue)}: the Design of ${issueLabel(issue)} changed while ${reviewer ?? "Codex"} ran ` +
      `(the flow task or its approval is not the one attacked). The result is parked at ${file}. ` +
      "Nothing was saved on the issue; run the attack again on the present Design."
    );
  const parsed = parseDesignFindings(prose);
  if ("error" in parsed)
    return (
      `design attack NOT saved for ${issueLabel(issue)}: the attack text could not be read (${parsed.error}). ` +
      `Full text: ${file}. Nothing was saved on the issue; the attack can be run again.`
    );
  const { findings } = parsed;
  const res = writeFlowRecord(issue, (flow) => saveAttack(flow, findings, now, file, reviewer));
  if ("error" in res)
    return (
      `design attack NOT saved for ${issueLabel(issue)}: ${res.error} Full text: ${file}. ` +
      "Nothing was saved on the issue."
    );
  const warned = parsed.warning ? ` Warning: ${parsed.warning}.` : "";
  const saved = `saved for ${issueLabel(issue)}: ${findings.length} findings (${tally(findings)}).${warned}`;
  if (findings.length === 0)
    return `${saved} Show them to the owner with mcp__ui__design, op "findings".`;
  return [saved, ...dispatchLines(findings)].join("\n");
}

/**
 * The receipt note for one finished run: "" unless this is a design attack with `issue`. Only a
 * clean run (companion exit 0) is evidence and is saved; a nonzero exit is the DEGRADED run of
 * codex-tool.js `degradedPrefix`, and saves nothing.
 * @param {string} mode @param {string | AttackPin | null} pin what attackStart returned
 * @param {number} code @param {string} prose @param {string} file
 * @param {string} [reviewer] the Claude reviewer that ran (#272); absent: Codex did
 * @returns {string}
 */
export function designAttackNote(mode, pin, code, prose, file, reviewer) {
  if (mode !== "design" || !pin || typeof pin !== "object") return "";
  if (code !== 0)
    return notSavedLine(
      pin,
      `the run is DEGRADED (exit ${code}), not evidence. Full text: ${file}`,
    );
  return saveDesignAttack(pin.key, prose, file, new Date().toISOString(), pin, reviewer);
}

/**
 * The one line for a design attack that stopped before its result could be saved (Codex off,
 * wrong folder, crash, no result, degraded run): "" unless `pin` is a design attack's pin.
 * @param {string | AttackPin | null} pin what attackStart returned @param {string} reason
 * @returns {string}
 */
export function notSavedLine(pin, reason) {
  if (!pin || typeof pin !== "object") return "";
  return `design attack NOT saved for ${issueLabel(pin.key)}: ${reason}. Run it again once fixed.`;
}
