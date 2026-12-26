// The rejection of one Publish review finding (#162): only the senior-analyst (session-permissions.js
// `rejectDecision`, checked again here on the call's own label), bound to the head of the kept review
// it judged, with an allowed kind, a reason and a path:line that exists in that commit. A valid
// rejection is posted on the pull request first and saved on the finding only when the post worked
// (tasks-store.review.js writeRejection).
import { spawnSync } from "node:child_process";
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { bareAgent } from "../../lib/consequential.js";
import { PROJECT_DIR } from "../core/config.js";
import { DESIGN_AGENT, REJECT_FINDING_TOOL, REJECT_REFUSED } from "../core/session-permissions.js";
import { issueLabel } from "../../lib/issue-ref.js";
import { resolveToolIssue } from "./issue-ctx.js";
import { findOpenFlow } from "../features/tasks/flow-task.js";
import { rejectionRefusal, writeRejection } from "../features/tasks/tasks-store.review.js";
import { readTasks } from "../features/tasks/tasks-store.js";
import { defaultGh } from "./codex-tool.pr-review.js";
import { locateIssueTrees, treeFor } from "../cli/issue-tree.js";

/** @typedef {import("../../lib/types.js").ReviewRecord} ReviewRecord */
/** @typedef {import("../../lib/types.js").FindingRejection} FindingRejection */
/** @typedef {{ issue: number | string, head: string, id: string, kind: string, reason: string, evidence: string }} RejectInput */
/** One git read without a shell: exit code and untrimmed stdout.
 * @typedef {(args: string[], cwd: string) => { code: number, stdout: string }} GitRead */
/**
 * @typedef {{
 *   callers: import("../core/session-permissions.js").CallerQueue,
 *   send: (obj: import("../../lib/types.js").OutMsg) => void,
 *   projectDir?: string,
 *   readReview?: (issue: string) => ReviewRecord | undefined,
 *   locate?: (issue: string, projectDir: string) => Parameters<typeof treeFor>[0],
 *   git?: GitRead,
 *   gh?: import("./codex-tool.pr-review.js").PrGh,
 *   write?: typeof writeRejection,
 *   now?: () => string,
 * }} RejectDeps
 */

/** The two allowed kinds. */
export const REJECT_KINDS = /** @type {const} */ (["not-caused", "cannot-happen"]);

const EVIDENCE = /^([^\s:][^:]*):([1-9]\d*)$/;
const REPO_ONLY =
  "Only a path:line of the reviewed commit is checked (a path inside the repository, then a colon and a line number, e.g. ui/lib/x.js:12); evidence outside the repository, such as a database row, is not accepted.";
const NOTHING = "Nothing was posted or saved.";

/** The real git read. @type {GitRead} */
const defaultGit = (args, cwd) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", timeout: 30_000, maxBuffer: 64 * 1024 * 1024 }); // prettier-ignore
  return { code: r.status ?? 1, stdout: r.stdout ?? "" };
};

/** The issue's kept review, read from the board. @param {string} issue */
const keptReview = (issue) => findOpenFlow(readTasks(), issue)?.flow?.review;

/** Why the input itself is refused, or null. @param {RejectInput} input @returns {string | null} */
function inputRefusal(input) {
  if (!(/** @type {readonly string[]} */ (REJECT_KINDS).includes(input.kind)))
    return `kind must be "not-caused" or "cannot-happen" (got "${input.kind}").`;
  if (!input.reason.trim()) return "a rejection needs a reason; reason is empty.";
  const m = EVIDENCE.exec(input.evidence.trim());
  if (
    !m ||
    /^(\/|~|\.\.(\/|$))|^\w+:\/\//.test(input.evidence.trim()) ||
    (m[1] ?? "").split("/").includes("..")
  )
    // prettier-ignore
    return `evidence "${input.evidence}" is not a path:line of the repository. ${REPO_ONLY}`;
  return null;
}

/** Why the evidence does not exist in commit `head`, or null.
 * @param {string} evidence @param {string} head @param {string} cwd @param {GitRead} git */
function evidenceRefusal(evidence, head, cwd, git) {
  const m = /** @type {RegExpExecArray} */ (EVIDENCE.exec(evidence));
  const [file, line] = [m[1] ?? "", Number(m[2])];
  const r = git(["cat-file", "blob", `${head}:${file}`], cwd);
  if (r.code !== 0) return `${file} does not exist in commit ${head.slice(0, 12)}. ${REPO_ONLY}`;
  const lines = r.stdout === "" ? 0 : r.stdout.split("\n").length - (r.stdout.endsWith("\n") ? 1 : 0); // prettier-ignore
  if (line > lines) return `${file} has ${lines} lines in commit ${head.slice(0, 12)}, so line ${line} does not exist.`; // prettier-ignore
  return null;
}

/** The pull-request comment of one rejection. @param {string} issue
 * @param {import("../../lib/types.js").ReviewFinding} f @param {FindingRejection} rej */
export function rejectionComment(issue, f, rej) {
  return [
    `**Review finding rejected** (${issueLabel(issue)}): ${f.id} [${f.severity}] ${f.title}`,
    `- review head: ${rej.head}`,
    `- kind: ${rej.kind}`,
    `- reason: ${rej.reason}`,
    `- evidence: ${rej.evidence} (exists in ${rej.head.slice(0, 12)})`,
    `- by: ${rej.by}`,
    ...(f.severity === "P0" ? ["- a rejected P0 stands only after the owner's answer"] : []),
  ].join("\n");
}

/** One reject call, after its caller is known. Exported for the tests.
 * @param {RejectInput} input @param {string} caller @param {RejectDeps} deps @returns {string} */
export function rejectFinding(input, caller, deps) {
  const d = { projectDir: PROJECT_DIR, readReview: keptReview, locate: locateIssueTrees, git: defaultGit, gh: defaultGh, write: writeRejection, now: () => new Date().toISOString(), ...deps }; // prettier-ignore
  if (bareAgent(caller) !== DESIGN_AGENT) return `REFUSED: ${REJECT_REFUSED} (this call: ${caller})`; // prettier-ignore
  const ref = resolveToolIssue(input.issue);
  if (!ref.ok && ref.reason !== "not-an-issue") return `REFUSED: ${ref.error} ${NOTHING}`;
  const issue = ref.ok ? ref.key : String(input.issue);
  const bad = inputRefusal(input);
  if (bad) return `REFUSED: ${bad} ${NOTHING}`;
  const review = d.readReview(issue);
  const refused = rejectionRefusal(review, input.head, input.id);
  if (refused || !review) return `REFUSED: ${issueLabel(issue)}: ${refused}. ${NOTHING}`;
  // The tree of the kept review's repo (#198; none: the project's one repo).
  const tree = treeFor(d.locate(issue, d.projectDir), review.repo, issue);
  if ("error" in tree) return `REFUSED: the work of ${issueLabel(issue)} cannot be found: ${tree.error}. ${NOTHING}`; // prettier-ignore
  const evidence = input.evidence.trim();
  const missing = evidenceRefusal(evidence, review.head, tree.worktree, d.git);
  if (missing) return `REFUSED: ${missing} ${NOTHING}`;
  const finding = /** @type {import("../../lib/types.js").ReviewFinding} */ (review.findings?.find((f) => f.id === input.id)); // prettier-ignore
  const kind = /** @type {FindingRejection["kind"]} */ (input.kind);
  /** @type {FindingRejection} */
  const rejection = { kind, reason: input.reason.trim(), evidence, head: review.head, by: caller, at: d.now() }; // prettier-ignore
  const body = rejectionComment(issue, finding, rejection);
  const r = d.gh(["pr", "comment", tree.branch, "--body-file", "-"], { cwd: tree.worktree, input: body }); // prettier-ignore
  if (r.code !== 0)
    return `NOT RECORDED: the rejection could not be posted on the pull request of ${tree.branch} (gh exit ${r.code}${r.stderr.trim() ? `: ${r.stderr.trim().slice(0, 300)}` : ""}). Nothing was saved.`; // prettier-ignore
  const w = d.write(issue, input.id, rejection);
  if ("error" in w) return `NOT SAVED: the rejection is posted on the pull request of ${tree.branch}, but it could not be saved: ${w.error}`; // prettier-ignore
  d.send({ type: "tasks", tasks: w.list });
  const said = `RECORDED: ${finding.id} [${finding.severity}] "${finding.title}" of the review of ${review.head.slice(0, 12)} on ${issueLabel(issue)} is rejected (${kind}, evidence ${evidence}); posted on the pull request of ${tree.branch} and saved on the finding.`; // prettier-ignore
  if (finding.severity !== "P0") return said;
  return `${said} A rejected P0 stands only after the owner's card: the owner answers "Rejection stands" or "Fix it".`; // prettier-ignore
}

/** Build the reject tool (registered by ui-server.js). @param {RejectDeps} deps */
export function makeRejectFindingTool(deps) {
  return tool(
    "reject_finding",
    "Reject ONE finding of the issue's kept Publish review. senior-analyst only. Bound to the head " +
      "of the review you judged; kind not-caused (the change did not cause it) or cannot-happen; a " +
      "reason; and evidence as path:line that exists in that commit. Posted on the pull request, " +
      "then saved on the finding. A rejected P0 stands only after the owner's card.",
    {
      issue: z
        .union([z.number().int(), z.string()])
        .describe("The issue whose kept Publish review you judged."),
      head: z.string().describe("The head commit of the review you judged (the kept review's head)."), // prettier-ignore
      id: z.string().describe('The finding id in that review, e.g. "F2".'),
      kind: z.string().describe('"not-caused" or "cannot-happen".'),
      reason: z.string().describe("Why the finding does not hold, in plain words."),
      evidence: z.string().describe("path:line in the reviewed commit, e.g. ui/lib/x.js:12."),
    },
    async (input, extra) => {
      const text = rejectFinding(input, deps.callers.take(REJECT_FINDING_TOOL, extra), deps);
      return { content: [{ type: /** @type {const} */ ("text"), text }] };
    },
  );
}
