// issuekit push-check, step 5: the lane verdicts of a cited issue and their judgement (moved out
// of issuekit-push.js, #198). Pure: no gh, no git — collectIssue there reads the issue and hands
// the node here. In a project with 2+ code repos only the pushed repo's own records decide (the
// `code-repo:` line, `codeRepoOf`); the issue-wide lane labels then decide nothing.
import { readHowFar } from "./how-far.js";
import { codeRepoOf } from "../../lib/issue-kinds.gate.js";
import { issueLabel } from "../../lib/issue-ref.js";

/** @typedef {import("./issuekit-lib.js").GhNode} GhNode */

/**
 * The newest verdict in one lane, read the way the commit gate reads it.
 * @typedef {{ state: "pass" | "blocked" | "unknown" | "none", sha: string, heading: string }} LaneVerdict
 */
/**
 * One published issue's pipeline state. `howFar` is the body's "How far" line (readHowFar);
 * `pipeline` = a `qa:`/`review:` lane label, or a lane verdict other than "none". `repo`: set only
 * in a project with 2+ code repos, the code repo whose records were read (the labels then decide
 * nothing); `unmarked`: the lanes whose newest verdict names no repo there.
 * @typedef {{ num: string, readable: boolean, labels: string[], qa: LaneVerdict, review: LaneVerdict,
 *   howFar: import("./how-far.js").HowFar, pipeline: boolean, repo?: string,
 *   unmarked?: ("qa" | "review")[] }} IssueState
 */
/** Whose verdicts a push reads: `codeRepo` is the pushed repo, `multi` true when the project has
 * 2+ code repos (a workspace with 2+ children). @typedef {{ codeRepo: string, multi: boolean }} RepoScope */

const PASS_NOTE = "( \\((re-?QA|re-?review|re-?run|round [0-9]+)\\))?[ \\t]*(\\n|$)";
const LANES = {
  qa: {
    lane: /(^|\n)## (🧪 )?QA( \([^)\n]*\))? —/,
    pass: new RegExp(`(^|\\n)## (🧪 )?QA( \\([^)\\n]*\\))? — PASS${PASS_NOTE}`, "i"),
    key: "qa-verified",
    block: /(^|\n)## (🧪 )?QA( \([^)\n]*\))? — (blocked|fail)/i,
  },
  review: {
    lane: /(^|\n)## (🔎 )?REVIEW( \([^)\n]*\))? —/,
    pass: new RegExp(`(^|\\n)## (🔎 )?REVIEW( \\([^)\\n]*\\))? — pass${PASS_NOTE}`, "i"),
    key: "review-verified",
    block: /(^|\n)## (🔎 )?REVIEW( \([^)\n]*\))? — (changes|needs-attention|blocked|reject)/i,
  },
};

/**
 * The LATEST verdict in a lane — not the latest pass. An older pass must not outlive a newer block.
 * @param {"qa" | "review"} lane @param {string[]} comments bodies, oldest first
 * @returns {LaneVerdict} */
export function laneVerdict(lane, comments) {
  const L = LANES[lane];
  const last = comments.filter((b) => L.lane.test(b)).at(-1);
  if (last === undefined) return { state: "none", sha: "", heading: "" };
  const heading = (L.lane.exec(last)?.[0] ?? "").replace(/^\n/, "");
  const line = last.slice(last.indexOf(heading)).split("\n")[0] ?? heading;
  if (L.pass.test(last)) {
    const sha = [...last.matchAll(new RegExp(`${L.key}: ([0-9a-f]{7,40})`, "g"))].at(-1)?.[1] ?? "";
    return { state: "pass", sha, heading: line };
  }
  if (L.block.test(last)) return { state: "blocked", sha: "", heading: line };
  return { state: "unknown", sha: "", heading: line.slice(0, 120) };
}

/** The line of a newest verdict that names no repo in a project with 2+ code repos. @param {string} num
 * @param {string} lane @param {string} repo */
export const unmarkedLine = (num, lane, repo) =>
  `${issueLabel(num)} newest ${lane.toUpperCase()} verdict names no repo (no \`code-repo:\` line), so it cannot be told apart from another repo's: record it again from ${repo}'s folder — a human reads it`;

/** Step 5: is the judgement that let each commit land still standing? In a project with 2+ code
 * repos (`i.repo` set) the labels STOP nothing, a lane with no verdict for that repo STOPs and a
 * lane whose newest verdict names no repo FLAGs.
 * @param {IssueState} i @param {string[]} stops @param {string[]} flags */
export function judgeIssue(i, stops, flags) {
  if (!i.readable) {
    stops.push(`${issueLabel(i.num)} could not be read (gh failed or no such issue) — fail-closed`);
    return;
  }
  const bad = i.labels.filter((l) => l === "qa:blocked" || l === "review:changes");
  if (bad.length && !i.repo)
    stops.push(
      `${issueLabel(i.num)} carries ${bad.join(" + ")} — back to implement (owning stage)`,
    );
  for (const lane of /** @type {const} */ (["qa", "review"])) {
    const v = i[lane];
    if (i.repo && i.unmarked?.includes(lane)) flags.push(unmarkedLine(i.num, lane, i.repo));
    else if (i.repo && v.state === "none")
      stops.push(
        `${issueLabel(i.num)} has no ${lane.toUpperCase()} verdict for ${i.repo} (another repo's records do not count) — the owning stage records one from ${i.repo}'s folder`,
      );
    else if (v.state === "blocked")
      stops.push(
        `${issueLabel(i.num)} newest ${lane.toUpperCase()} verdict blocks: "${v.heading}" — back to implement`,
      );
    else if (v.state === "unknown")
      flags.push(
        `${issueLabel(i.num)} ${lane.toUpperCase()} verdict word not recognised: "${v.heading}" — a human reads it`,
      );
  }
  if (!i.pipeline)
    flags.push(
      `${issueLabel(i.num)} shows NO pipeline state (no lane label, no verdict) — not this pipeline's issue?`,
    );
}

/** Does the issue show pipeline state: a lane label, or a lane verdict other than "none"?
 * @param {string[]} labels @param {LaneVerdict} qa @param {LaneVerdict} review */
const showsPipeline = (labels, qa, review) =>
  labels.some((l) => /^(qa|review):/.test(l)) || qa.state !== "none" || review.state !== "none";

/** An issue nobody could read. @param {string} num @returns {IssueState} */
export const unreadableIssue = (num) => ({
  num,
  readable: false,
  labels: [],
  qa: laneVerdict("qa", []),
  review: laneVerdict("review", []),
  howFar: "none",
  pipeline: false,
});

/** The state of a read issue `node`. With `scope.multi`, another repo's records are left out and
 * a lane whose newest verdict names no repo is `unmarked`; else every record counts, as before.
 * @param {string} num @param {GhNode} node @param {RepoScope} [scope] @returns {IssueState} */
export function issueStateOf(num, node, scope) {
  const labels = (node.labels ?? [])
    .map((l) => (typeof l === "string" ? l : (l.name ?? "")))
    .filter(Boolean);
  const all = (node.comments ?? []).map((c) => c.body ?? "");
  const repo = scope?.multi ? scope.codeRepo.toLowerCase() : "";
  const comments = repo ? all.filter((b) => (codeRepoOf(b)?.toLowerCase() ?? repo) === repo) : all;
  const qa = laneVerdict("qa", comments);
  const review = laneVerdict("review", comments);
  const state = { num, readable: true, labels, qa, review, howFar: readHowFar(node.body) };
  if (!scope?.multi) return { ...state, pipeline: showsPipeline(labels, qa, review) };
  const unmarked = /** @type {const} */ (["qa", "review"]).filter((l) => {
    const last = comments.filter((b) => LANES[l].lane.test(b)).at(-1);
    return last !== undefined && codeRepoOf(last) === null;
  });
  return { ...state, pipeline: showsPipeline(labels, qa, review), repo: scope.codeRepo, unmarked };
}
