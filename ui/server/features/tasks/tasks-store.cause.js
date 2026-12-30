// The moves held by an issue record. A small change (#324) goes to Build only with its contract.
// A bug goes to its cause first (#319): an issue on the bug route (FlowState.route "bug") moves
// from Triage to Direction only when its Triage record says the cause is found. The record is read
// on GitHub once per move, through issuesReader (one 30 s budget). No record, "not found", or a
// read that fails refuses; "not found" names the one card the owner gets instead.
import { kindOf } from "../../../lib/issue-texts.js";
import { issueArg, issueLabel } from "../../../lib/issue-ref.js";
import { json } from "../../cli/issue-landing.js";
import { isContract } from "../../cli/issuekit-record.js";
import { openFlowOf } from "./tasks-store.wait.js";
import { issuesReader } from "./publish-check.js";
import { proofOnlyRefusal } from "./tasks-store.proof-only.js";
import { readBuildOutside } from "../../../lib/project-settings.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./publish-check.js").PublishDeps} PublishDeps */

/** The Cause line as the triage template writes it (ui/lib/issue-kinds.js). */
const CAUSE_LINE = /^- \*\*Cause:\*\* (found|not found)\s*$/m;

/** The cause of a Triage record's text: "found", "not found", or null when it says none.
 * @param {unknown} body @returns {string | null} */
export function causeOf(body) {
  if (kindOf(body) !== "triage" || typeof body !== "string") return null;
  return CAUSE_LINE.exec(body)?.[1] ?? null;
}

/** The newest Triage record of `repo#n` (highest comment id): `{ cause }`, cause null when it says
 * none; null when there is no record. Throws when the comments cannot be read.
 * @param {string} repo @param {string} n @param {(a: string[]) => string} gh
 * @returns {{ cause: string | null } | null} */
function triageRecord(repo, n, gh) {
  const pages = json(gh(["api", `repos/${repo}/issues/${n}/comments`, "--paginate", "--slurp"]));
  if (!Array.isArray(pages)) throw new Error(`gh gave no comment list for ${repo}#${n}`);
  const all = /** @type {{ id?: unknown, body?: unknown }[]} */ (pages.flat());
  const found = all
    .filter((c) => kindOf(c?.body) === "triage" && /^\d+$/.test(String(c.id)))
    .sort((a, b) => (BigInt(String(a.id)) < BigInt(String(b.id)) ? 1 : -1))[0];
  return found ? { cause: causeOf(found.body) } : null;
}

/**
 * Why op "flow" may not take a bug-route issue from Triage to Direction, or undefined: every other
 * op and issue, and a Triage record that says the cause is found.
 * @param {Task[]} list @param {{ issue?: string | number, to?: string }} op @param {string} projectDir
 * @param {PublishDeps} [deps] @returns {string | undefined} */
export function causeRefusal(list, op, projectDir, deps = {}) {
  if (op.to !== "direction") return undefined;
  const { key, state } = openFlowOf(list, op.issue);
  if (!key || state?.at !== "triage" || state.route !== "bug") return undefined;
  const head = `move to "direction" refused: ${issueLabel(key)} is a bug, and Direction opens only when its Triage record says the cause is found`;
  const record = `issuekit record ${key} --kind triage with "cause": "found" and the cause in "rootCause"`;
  let read;
  try {
    const reader = issuesReader(projectDir, deps, key);
    if (!reader) return `${head}; this project has no GitHub repo, so no Triage record is there.`;
    read = triageRecord(reader.repo, reader.number, reader.gh);
  } catch (e) {
    return `${head}; the issue's comments cannot be read: ${e instanceof Error ? e.message : String(e)}. Nothing was written; try again.`;
  }
  if (read?.cause === "found") return undefined;
  if (read?.cause === "not found")
    return `${head}, and it says not found. Give the owner one card: {op:"flow", issue:${issueArg(key)}, to:"waiting-owner", why:"<what was checked and what is missing>"}.`;
  return `${head}, and it has ${read ? "no cause line" : "no Triage record"}. Find the cause, then ${record}; when it is not found, record "cause": "not found".`;
}

/** The head of contractRefusal for the move of `state` to `to`, or undefined when the move needs no
 * contract: a small change's Contract → Build (#324); in a project built outside the hub, Contract
 * or Design → Proof (#340: its contract comes first; the landing check runs after this).
 * @param {string} key @param {import("../../../lib/types.js").FlowState} state
 * @param {string | undefined} to @param {string} projectDir @returns {string | undefined} */
function contractHead(key, state, to, projectDir) {
  if (to === "build" && state.at === "contract" && state.route === "small")
    return `move to "build" refused: ${issueLabel(key)} is a small change, and Build opens only once its contract is the issue body`; // prettier-ignore
  const early = to === "proof" && (state.at === "contract" || state.at === "design");
  if (!early || !readBuildOutside(projectDir)) return undefined;
  return `move to "proof" refused: ${issueLabel(key)} goes from ${state.at === "contract" ? "Contract" : "Design"} to Proof only once its contract is the issue body (its contract comes first)`; // prettier-ignore
}

/**
 * Why op "flow" may not take a small-route issue from Contract to Build (#324), or, in a project
 * built outside the hub, an issue from Contract or Design to Proof (#340), or undefined: every
 * other op and issue, and an issue whose body is the contract `issuekit record --kind contract`
 * wrote (isContract). Read like the Triage record above: issuesReader, once per move; a read that
 * fails refuses. @param {Task[]} list @param {{ issue?: string | number, to?: string }} op
 * @param {string} projectDir @param {PublishDeps} [deps] @returns {string | undefined} */
export function contractRefusal(list, op, projectDir, deps = {}) {
  const { key, state } = openFlowOf(list, op.issue);
  const head = key && state ? contractHead(key, state, op.to, projectDir) : undefined;
  if (!key || !head) return undefined;
  let body;
  try {
    const reader = issuesReader(projectDir, deps, key);
    if (!reader) return `${head}; this project has no GitHub repo, so no contract is there.`;
    const issue = /** @type {{ body?: unknown } | null} */ (json(reader.gh(["api", `repos/${reader.repo}/issues/${reader.number}`]))); // prettier-ignore
    body = issue?.body;
  } catch (e) {
    return `${head}; the issue cannot be read: ${e instanceof Error ? e.message : String(e)}. Nothing was written; try again.`;
  }
  if (typeof body === "string" && isContract(body)) return undefined;
  return `${head}, and it has no contract. Write it first: issuekit record ${key} --kind contract --from-file <json>.`;
}

/** The moves op "flow" makes only on an issue record (tasks-store.js flowMove): Contract → Proof on
 * a real Proof line (#219, tasks-store.proof-only.js), a bug's Triage → Direction on a found cause
 * (causeRefusal), a small change's Contract → Build on a written contract (#324, contractRefusal).
 * The refusal, or undefined.
 * @param {Task[]} list @param {{ issue?: string | number, to?: string }} op @param {string} projectDir
 * @param {PublishDeps} [deps] @returns {string | undefined} */
export const recordRefusal = (list, op, projectDir, deps) =>
  proofOnlyRefusal(list, op, projectDir, deps) ??
  causeRefusal(list, op, projectDir, deps) ??
  contractRefusal(list, op, projectDir, deps);
