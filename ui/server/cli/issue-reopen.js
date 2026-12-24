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
  const pages = json(gh(["api", `repos/${repo}/issues/${num(issue)}/comments`, "--paginate", "--slurp"])); // prettier-ignore
  if (!Array.isArray(pages)) throw new Error(`gh gave no comment list for ${repo}#${num(issue)}`);
  /** @type {{ id: bigint, result: string }[]} */
  const proofs = [];
  for (const c of /** @type {{ id?: unknown, body?: unknown }[]} */ (pages.flat())) {
    const result = proofResultOf(c?.body);
    if (result && /^\d+$/.test(String(c.id))) proofs.push({ id: BigInt(String(c.id)), result });
  }
  proofs.sort((a, b) => (a.id < b.id ? 1 : -1));
  return proofs[0]?.result ?? null;
}
