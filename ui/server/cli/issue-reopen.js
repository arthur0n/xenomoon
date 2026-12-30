// A closed issue goes back to open (#232): the ONE place that runs `gh issue reopen`, and only on
// an issue that reads CLOSED. Its callers: `issuekit record <N> --kind proof` with result failed
// (issuekit-record.proof.js), and the tasks tool's placement of a closed issue at a step
// (features/tasks/tasks-store.reopen.js). `gh` returns stdout and throws on any failure; the
// caller gives it its deadline. Also the result of the issue's newest proof comment, which both
// read before they reopen or move it.
import { json } from "./issue-landing.js";
import { kindOf } from "../../lib/issue-texts.js";
import { KINDS } from "../../lib/issue-kinds.js";

/** @typedef {(args: string[]) => string} GhText gh's stdout; throws when gh fails */

/** The proof template (ui/lib/issue-kinds.gate.js) and its results, in its order. */
const PROOF = /** @type {import("../../lib/issue-kinds.js").KindSpec} */ (KINDS.proof);
const RESULTS = PROOF.fields.find((f) => f.name === "result")?.values ?? [];

/** @param {string | number} issue */
const num = (issue) => String(issue).replace(/^#/, "");

/** The state of `repo#issue` ("OPEN", "CLOSED"). @param {string} repo @param {string | number} issue
 * @param {GhText} gh @returns {string} */
export function issueState(repo, issue, gh) {
  const read = /** @type {{ state?: unknown } | null} */ (
    json(gh(["issue", "view", num(issue), "-R", repo, "--json", "state"]))
  );
  if (typeof read?.state !== "string" || !read.state)
    throw new Error(`gh gave no state for ${repo}#${num(issue)}`);
  return read.state;
}

/** Reopen `repo#issue`, only when it reads CLOSED. `reopened`: whether gh reopened it now.
 * Throws when the read or the reopen fails. @param {string} repo @param {string | number} issue
 * @param {GhText} gh @param {string} [state] the state already read in this move
 * @returns {{ reopened: boolean }} */
export function reopenIfClosed(repo, issue, gh, state) {
  if ((state ?? issueState(repo, issue, gh)) !== "CLOSED") return { reopened: false };
  gh(["issue", "reopen", num(issue), "-R", repo]);
  return { reopened: true };
}

/** The result of a proof comment's text ("works", "failed", "setup not ready", "none"), read from
 * its heading line as the template writes it; null when it is no proof record.
 * @param {unknown} body @returns {string | null} */
export function proofResultOf(body) {
  if (kindOf(body) !== "proof" || typeof body !== "string") return null;
  const head = body.trimStart().split(/\r?\n/)[1]?.trimEnd() ?? "";
  return RESULTS.find((v) => PROOF.heading({ result: v }, "") === head) ?? null;
}

/** The result of the NEWEST proof comment of `repo#issue` (highest comment id), null when it has
 * none. Throws when the comments cannot be read. @param {string} repo @param {string | number} issue
 * @param {GhText} gh @returns {string | null} */
export function newestProof(repo, issue, gh) {
  const text = gh(["api", `repos/${repo}/issues/${num(issue)}/comments`, "--paginate", "--slurp"]);
  return proofsIn(text, `${repo}#${num(issue)}`)[0]?.result ?? null;
}

/** Every proof comment of a comment list as `gh api … --paginate --slurp` gives it (`text`), newest
 * first (highest comment id): its result and its time, the last edit (`updated_at`, else
 * `created_at`; "" when GitHub gave neither): a comment edited to its result later counts from
 * then. Throws when `text` is no comment list (`label` names the issue): a failed read is never
 * "no proof". @param {string} text @param {string} label
 * @returns {{ id: bigint, result: string, at: string }[]} */
export function proofsIn(text, label) {
  const pages = json(text);
  if (!Array.isArray(pages)) throw new Error(`gh gave no comment list for ${label}`);
  /** @type {{ id: bigint, result: string, at: string }[]} */
  const proofs = [];
  for (const c of /** @type {{ id?: unknown, body?: unknown, created_at?: unknown, updated_at?: unknown }[]} */ (
    pages.flat()
  )) {
    const result = proofResultOf(c?.body);
    const stamp = typeof c?.updated_at === "string" ? c.updated_at : c?.created_at;
    const at = typeof stamp === "string" ? stamp : "";
    if (result && /^\d+$/.test(String(c.id))) proofs.push({ id: BigInt(String(c.id)), result, at });
  }
  return proofs.sort((a, b) => (a.id < b.id ? 1 : -1));
}

/** The newest proof comment that says failed (#340), whatever proof came after it: the one with the
 * latest time (proofsIn: its last edit), not the highest id; `at` "" when the time of a failed one
 * cannot be read (the caller reads that as a failed read). null when none. Throws as proofsIn.
 * @param {string} text @param {string} label @returns {{ at: string } | null} */
export function newestFailedProof(text, label) {
  const failed = proofsIn(text, label).filter((p) => p.result === "failed");
  if (!failed.length) return null;
  if (failed.some((p) => !Number.isFinite(Date.parse(p.at)))) return { at: "" };
  const latest = failed.reduce((a, b) => (Date.parse(b.at) > Date.parse(a.at) ? b : a));
  return { at: latest.at };
}
