// Contract → Proof with no code (#219): the owner's pick "Go to Proof" on the wait card of an issue
// that waits from Contract. The move goes on only when the contract has a real Proof line: the
// issue body is read with gh once, through issueStateOf with `body` (its repo, its deadline).
// "Proof: none", no Proof line, or a read that fails refuses, and the card stays open
// (tasks-store.js pickMove).
import { openFlowOf } from "./tasks-store.wait.js";
import { issueLabel } from "../../../lib/issue-ref.js";
import { issueStateOf } from "./publish-check.js";

/** @typedef {import("./publish-check.js").PublishDeps} PublishDeps */

// Optional bullet, optional bold around the label, "Proof", colon (the shape of contract.md).
const PROOF_LINE = /^\s*(?:[-*]\s+)?(?:\*\*)?\s*proof\s*(?:\*\*)?\s*:\s*(?:\*\*)?(.*)$/i;

/** A value that says none: "none" (any case) at its start, not followed by a letter, digit or "_". */
const NONE = /^none(?![\p{L}\p{N}_])/iu;

/** The value of the first "Proof:" line of `body` up to its first comma, bold and backticks
 * stripped; "" when there is none. @param {unknown} body @returns {string} */
export function proofValue(body) {
  if (typeof body !== "string") return "";
  const line = body.split(/\r?\n/).find((l) => PROOF_LINE.test(l));
  const raw = line ? (PROOF_LINE.exec(line)?.[1] ?? "") : "";
  return (raw.split(",")[0] ?? "").replace(/\*\*|`/g, "").trim();
}

/** Why op "flow" may not take the issue from Waiting for the owner (from Contract) to Proof, or
 * undefined: every other op, and a contract with a real Proof line.
 * @param {import("../../../lib/types.js").Task[]} list @param {{ issue?: string | number, to?: string }} op
 * @param {string} projectDir @param {PublishDeps} [deps] @returns {string | undefined} */
export function proofOnlyRefusal(list, op, projectDir, deps = {}) {
  if (op.to !== "proof") return undefined;
  const { key, state } = openFlowOf(list, op.issue);
  if (!key || state?.at !== "waiting-owner" || state.from !== "contract") return undefined;
  const head = `move to "proof" refused: ${issueLabel(key)} goes from Contract to Proof only with a real Proof line in its contract`;
  let value;
  try {
    value = proofValue(issueStateOf(key, projectDir, deps, { body: true }).body);
  } catch (e) {
    return `${head}, and its issue cannot be read: ${e instanceof Error ? e.message : String(e)}`;
  }
  if (!value) return `${head}, and it has none.`;
  if (NONE.test(value)) return `${head}, and it says "Proof: none".`;
  return undefined;
}
