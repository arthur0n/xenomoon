// The design attack's link to the board (#113): the codex tool (codex-tool.js) calls
// attackStart BEFORE anything spawns, designAttackNote AFTER the run and attackEnd in a `finally`
// (the pin ties the save to the Design that was attacked; #113 fix round 1). The findings saved
// on the issue's flow task are read from Codex's own full text (the parked file's content),
// never from an agent's copy. Writes go through tasks-store.js (writeFlowRecord) only.
// This file must not import codex-tool.js (no import cycle).
import { parseDesignFindings } from "../integrations/codex/design-findings.js";
import { saveAttack } from "../features/tasks/design-record.js";
import { canonicalIssue, fromLegacyTitle } from "../features/tasks/flow-machine.js";
import { findOpenFlow } from "../features/tasks/flow-task.js";
import { readTasks, writeFlowRecord } from "../features/tasks/tasks-store.js";

/** @typedef {import("../../lib/types.js").DesignFinding} DesignFinding */
/** What one run attacks: the issue, its open flow task's id, the Design's approval time
 * and its number of slices (`slices`, read in the same step as `approvedAt`; nothing reads it yet).
 * @typedef {{ key: string, taskId: string, approvedAt: string, slices: number }} AttackPin */

const NOTHING_RUN = "Nothing was run.";
/** Issues with a design attack in flight (this process). Added by attackStart, removed by
 * attackEnd in the codex tool's `finally`, whatever the run's outcome. @type {Set<string>} */
const RUNNING = new Set();

/** @param {unknown} s @returns {boolean} */
const hasText = (s) => typeof s === "string" && s.trim() !== "";

/** @param {number} n */
const findingsWord = (n) => `${n} finding${n === 1 ? "" : "s"}`;

/**
 * Why a call with `issue` cannot run (a string), or the pin of what it attacks; null without
 * `issue`. Checked before Codex runs, so a paid run never starts when its result could not be
 * saved. A pin marks the issue as running: the caller must hand it to attackEnd when the run ends.
 * @param {{ issue?: string | number, design?: string }} input @returns {string | AttackPin | null}
 */
export function attackStart(input) {
  const { issue } = input;
  if (issue == null || (typeof issue === "string" && issue.trim() === "")) return null;
  if (!hasText(input.design))
    return (
      'issue is read only by a design attack (kind:"adversarial-review" with design). ' +
      `${NOTHING_RUN} Call again with design, or without issue.`
    );
  const key = canonicalIssue(issue);
  if (!key) return `issue "${issue}" is not an issue number. ${NOTHING_RUN} Pass e.g. issue:84.`;
  if (RUNNING.has(key)) return `a design attack on #${key} is already running. ${NOTHING_RUN}`;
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
      `#${key} has no open flow task: start the flow of the issue first, with the tasks tool ` +
      `op "flow" ({op:"flow", issue:${key}}). ${NOTHING_RUN}`
    );
  if (flow.at !== "design")
    return (
      `#${key} is at "${flow.at}", not "design": a Design is attacked only at the Design step. ` +
      `Move the issue to Design first ({op:"flow", issue:${key}, to:"design"}). ${NOTHING_RUN}`
    );
  if (!flow.design)
    return (
      `#${key} has no approved Design: show the Design to the owner with \`mcp__ui__design\` ` +
      `first and get the approval, then attack it. ${NOTHING_RUN}`
    );
  if (flow.attack)
    return (
      `the Design of #${key} was already attacked (${findingsWord(flow.attack.findings.length)}): ` +
      `show them with \`mcp__ui__design\`, op \`findings\`. ${NOTHING_RUN}`
    );
  return {
    key,
    taskId: open.id,
    approvedAt: flow.design.approvedAt,
    slices: flow.design.slices.length,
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

/**
 * Parse Codex's FULL design-attack text and save its findings on the issue's flow task.
 * @param {string | number} issue @param {string} prose the full text (as parked in `file`)
 * @param {string} file the parked file @param {string} now ISO time
 * @param {AttackPin} [pin] when given, saved only while the issue's open flow task still has the
 *   pinned task id and approval time (both read in the same synchronous step as the write)
 * @returns {string} a one-line note for the receipt
 */
export function saveDesignAttack(issue, prose, file, now, pin) {
  if (pin && !stillPinned(pin))
    return (
      `design attack NOT saved for #${issue}: the Design of #${issue} changed while Codex ran ` +
      `(the flow task or its approval is not the one attacked). The result is parked at ${file}. ` +
      "Nothing was saved on the issue; run the attack again on the present Design."
    );
  const parsed = parseDesignFindings(prose);
  if ("error" in parsed)
    return (
      `design attack NOT saved for #${issue}: the attack text could not be read (${parsed.error}). ` +
      `Full text: ${file}. Nothing was saved on the issue; the attack can be run again.`
    );
  const { findings } = parsed;
  const res = writeFlowRecord(issue, (flow) => saveAttack(flow, findings, now, file));
  if ("error" in res)
    return (
      `design attack NOT saved for #${issue}: ${res.error} Full text: ${file}. ` +
      "Nothing was saved on the issue."
    );
  return (
    `saved for #${issue}: ${findings.length} findings (${tally(findings)}). ` +
    'Show them to the owner with mcp__ui__design, op "findings".'
  );
}

/**
 * The receipt note for one finished run: "" unless this is a design attack with `issue`. Only a
 * clean run (companion exit 0) is evidence and is saved; a nonzero exit is the DEGRADED run of
 * codex-tool.js `degradedPrefix`, and saves nothing.
 * @param {string} mode @param {string | AttackPin | null} pin what attackStart returned
 * @param {number} code @param {string} prose @param {string} file @returns {string}
 */
export function designAttackNote(mode, pin, code, prose, file) {
  if (mode !== "design" || !pin || typeof pin !== "object") return "";
  if (code !== 0)
    return notSavedLine(
      pin,
      `the run is DEGRADED (exit ${code}), not evidence. Full text: ${file}`,
    );
  return saveDesignAttack(pin.key, prose, file, new Date().toISOString(), pin);
}

/**
 * The one line for a design attack that stopped before its result could be saved (Codex off,
 * wrong folder, crash, no result, degraded run): "" unless `pin` is a design attack's pin.
 * @param {string | AttackPin | null} pin what attackStart returned @param {string} reason
 * @returns {string}
 */
export function notSavedLine(pin, reason) {
  if (!pin || typeof pin !== "object") return "";
  return `design attack NOT saved for #${pin.key}: ${reason}. Run it again once fixed.`;
}
