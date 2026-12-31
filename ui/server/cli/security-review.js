// The security review of a change (#255): every commit that carries code gets Claude Code's
// `/security-review` before it is pushed. This file holds the private file of one commit and THE
// one check, "was this exact commit reviewed, with no open high finding?" (reviewCheck), which
// every push asks: .husky/pre-push (this file run with --push; it only READS the saved result and
// never starts Claude), push-check (issuekit-push.js pushGateVerdict) and the push gate of an agent
// (issuekit-push.js pushContractStops). The review run itself is security-review.run.js; the
// command `issuekit security-review` is security-review.cli.js.
//
// The private file: <git common dir>/xenomoon-security/<full commit id>.json, folder 0700, file
// 0600, only on this Mac and never in git. Only a FINISHED run writes it. A rebased or changed
// commit has a new id, so it needs a new review; a reason written for the old one does not count.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runGitSteps, updateMergeSetsSteps } from "./base-repo.js";

/** A git call in one folder and its answer (base-repo.js GitAnswer).
 * @typedef {(args: string[]) => { status: number | null, out: string, err?: string }} GitRun */
/** One finding as the private file keeps it; `reason` is the words that let a high go out.
 * @typedef {{ id: number, severity: "high" | "medium" | "low", confidence: number, file: string,
 *   line: number, title: string, why: string, fix: string, reason?: string }} Finding */
/** The private file of one reviewed commit. `noRun`: why Claude was not started (the net diff
 * against the target is empty); such a record has no findings and passes like any finished one.
 * `parts`: the number of parts a big change was reviewed in (#276), absent for one. `target` is
 * the target commit; `targetBranch` its branch and `base` the merge base (#276: the command
 * returns a saved result only for exactly that comparison).
 * `rules`: the review rules it was made under (REVIEW_RULES, #303); absent in an older file.
 * @typedef {{ commit: string, target: string, at: string, claude: string,
 *   usage: Record<string, unknown>, findings: Finding[], noRun?: string, parts?: number,
 *   targetBranch?: string, base?: string, rules?: number }} ReviewRecord */
/** What a push sends: `old` the remote's commit of the branch (a sha or a ref; "" or unknown: the
 * commits on no branch of `remote`), `branch` the name the refusal's command carries.
 * @typedef {{ old: string, remote: string, branch: string }} PushRange */

/** The folder of the private files, inside the git common dir. */
export const SECURITY_DIR = "xenomoon-security";
/** The severities a finding may carry, worst first. */
export const SEVERITIES = /** @type {const} */ (["high", "medium", "low"]);
/** The version of the review rules (#303), one for a whole review and its parts. A saved result
 * of another version is never reused and never lets a push pass; raise it when a fix changes what
 * a review reads. 2 (#345): with an update merge in the range, only our own commits are read. */
export const REVIEW_RULES = 2;

/** A git runner in `dir` (no shell; the environment as it is, so a hook's git sees its repo).
 * @param {string} dir @returns {GitRun} */
export function gitIn(dir) {
  return (args) => {
    const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }); // prettier-ignore
    return { status: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
  };
}

/** The full id of the commit `ref` names (a tag is peeled), or "". @param {GitRun} git @param {string} ref */
export function commitOf(git, ref) {
  const r = git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  const sha = r.status === 0 ? r.out.trim() : "";
  return /^[0-9a-f]{40,64}$/.test(sha) ? sha : "";
}

/** The private file of `commit`, or "" when the git folder cannot be read.
 * @param {GitRun} git @param {string} commit */
export function recordPath(git, commit) {
  const r = git(["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  const dir = r.status === 0 ? r.out.trim() : "";
  return dir ? path.join(dir, SECURITY_DIR, `${commit}.json`) : "";
}

/** A finding is one of the fixed severities with a whole positive id.
 * @param {unknown} f @returns {f is Finding} */
const isFinding = (f) => {
  const o = /** @type {Record<string, unknown>} */ (f && typeof f === "object" ? f : {});
  return Number.isInteger(o.id) && SEVERITIES.includes(/** @type {never} */ (o.severity));
};

/** The private file at `file` for `commit`: the record, `null` when there is none, or `"broken"`
 * when it is there but cannot be read as the record of exactly that commit.
 * @param {string} file @param {string} commit @returns {ReviewRecord | null | "broken"} */
export function readRecord(file, commit) {
  /** @type {string} */
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    return /** @type {NodeJS.ErrnoException} */ (e).code === "ENOENT" ? null : "broken";
  }
  try {
    const v = /** @type {unknown} */ (JSON.parse(text));
    const r = /** @type {Partial<ReviewRecord>} */ (v && typeof v === "object" ? v : {});
    const ok = r.commit === commit && Array.isArray(r.findings) && r.findings.every(isFinding);
    return ok ? /** @type {ReviewRecord} */ (r) : "broken";
  } catch {
    return "broken";
  }
}

/** The high findings of `r` that have no reason. @param {ReviewRecord} r @returns {Finding[]} */
export const openHighs = (r) =>
  r.findings.filter((f) => f.severity === "high" && !(typeof f.reason === "string" && f.reason.trim())); // prettier-ignore

/** "1 high, 2 low" (only the severities found), or "no findings". @param {Finding[]} findings */
export function countText(findings) {
  const parts = SEVERITIES.flatMap((s) => {
    const n = findings.filter((f) => f.severity === s).length;
    return n ? [`${n} ${s}`] : [];
  });
  return parts.join(", ") || "no findings";
}

// ---- Which changes need no review (the approved Design: "No review for: only text, styles,
// images or tests; agent prompts; an update from a base repo"). Agent prompts are Markdown, so
// they are text. Any other kind, .svg included, is code.
const TEXT = /\.(md|mdx|markdown|txt|rst)$/i;
const STYLE = /\.(css|scss|sass|less)$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?)$/i;
const TEST = /\.test\.[cm]?[jt]sx?$/i;

/** Whether the file `name` needs no security review (text, style, image or test).
 * @param {string} name */
export const exemptFile = (name) => [TEXT, STYLE, IMAGE, TEST].some((r) => r.test(name));

/** The git log revisions of what a push of `commit` sends: `<old>..<commit>` when the remote's
 * commit is known here, else the commits on no branch of the remote. @param {GitRun} git
 * @param {PushRange} range @param {string} commit */
function sentRevs(git, range, commit) {
  const old = range.old && !/^0+$/.test(range.old) ? commitOf(git, range.old) : "";
  return old ? [`${old}..${commit}`] : [commit, "--not", `--remotes=${range.remote}`];
}

/** The files each sent commit changed, by full id. `-m`: a merge is listed against EACH parent, so
 * code in a merge resolution (or brought by the merge) counts; plain `--name-only` lists nothing
 * for a merge. Null when git could not be read. @param {GitRun} git @param {string[]} revs
 * @returns {Map<string, string[]> | null} */
function filesBySha(git, revs) {
  const log = git(["log", "-m", "--name-only", "--format=%x00%H", ...revs, "--"]);
  if (log.status !== 0) return null;
  /** @type {Map<string, string[]>} */ const out = new Map();
  let sha = "";
  for (const line of log.out.split("\n")) {
    if (line.startsWith("\0")) sha = line.slice(1).trim();
    else if (line && sha) out.set(sha, [...(out.get(sha) ?? []), line]);
  }
  return out;
}

/** Why the push of `commit` needs no review ("nothing is sent", "only text, …", "only an update
 * from the base repo"), "" when it needs one, or null when git could not be read. An update merge
 * (base-repo.js) exempts only itself and the base commits it brings; every other sent commit is
 * judged by the files it changed.
 * @param {GitRun} git @param {PushRange} range @param {string} commit @returns {string | null} */
export function exemptWhy(git, range, commit) {
  const revs = sentRevs(git, range, commit);
  const sent = git(["rev-list", ...revs, "--"]);
  if (sent.status !== 0) return null;
  if (!sent.out.trim()) return "nothing is sent";
  /** @type {Set<string>} */ let fromBase;
  try {
    const { merges, base } = runGitSteps(updateMergeSetsSteps("", revs, true), git);
    fromBase = new Set([...merges.map((m) => m.sha), ...base]);
  } catch {
    return null;
  }
  const ours = sent.out.split("\n").filter((s) => s && !fromBase.has(s));
  if (!ours.length) return "only an update from the base repo is sent";
  const bySha = filesBySha(git, revs);
  if (!bySha) return null;
  const files = ours.flatMap((s) => bySha.get(s) ?? []);
  if (!files.length) return "no file changes";
  return files.every(exemptFile) ? "only text, styles, images or tests change" : "";
}

/** The command a refusal names. @param {string} branch */
export const reviewCommand = (branch) => `issuekit security-review${branch ? ` ${branch}` : ""}`;

/** What the "not reviewed" stop adds: the private file cannot be read, or its review was made
 * under older review rules (#303), or nothing. @param {ReviewRecord | null | "broken"} rec
 * @param {string} file */
function notReviewedWhy(rec, file) {
  if (rec === "broken") return ` (its private file ${file || "folder"} cannot be read)`;
  return rec ? " under the current review rules" : "";
}

/** THE one check (#255): was this exact commit reviewed, with no open high finding? `stop` is ""
 * when the push may go (nothing is sent, nothing needs a review, or the private file of exactly
 * this commit is finished and every high has a reason), else one line naming the command to run.
 * `note` shows the medium and low findings (no stop). A git folder or file that cannot be read is
 * never a pass. Reads only: it never starts Claude.
 * @param {GitRun} git @param {PushRange} range @param {string} ref the pushed commit (a ref or sha)
 * @returns {{ stop: string, note: string }} */
export function reviewCheck(git, range, ref) {
  const commit = commitOf(git, ref);
  const run = reviewCommand(range.branch);
  if (!commit) return { stop: `security review: the commit ${ref} could not be read, so its review cannot be checked; run \`${run}\` in the repo, then push again`, note: "" }; // prettier-ignore
  const short = commit.slice(0, 7);
  const file = recordPath(git, commit);
  const rec = file ? readRecord(file, commit) : "broken";
  const current = rec && rec !== "broken" && rec.rules === REVIEW_RULES;
  if (current && !openHighs(rec).length)
    return { stop: "", note: rec.findings.length ? `security review of ${short}: ${countText(rec.findings)} (no stop), in ${file}` : "" }; // prettier-ignore
  // A saved open high always refuses, whatever the exemption or the rules version says.
  if (rec && rec !== "broken" && openHighs(rec).length) {
    const ids = openHighs(rec)
      .map((f) => f.id)
      .join(", ");
    return { stop: `security review: commit ${short} has ${openHighs(rec).length} open high finding(s) (ids ${ids}, in ${file}). Fix them (a new commit gets a new review), or give each a reason: \`${run} --finding <id> --reason "<why>"\` (a false alarm: the pusher writes it, never the author; a real one: the owner's yes is the reason)`, note: "" }; // prettier-ignore
  }
  const why = exemptWhy(git, range, commit);
  if (why) return { stop: "", note: "" };
  if (why === null) return { stop: `security review: git could not tell what the push of ${short} sends, so it counts as not reviewed; run \`${run}\`, then push again`, note: "" }; // prettier-ignore
  return { stop: `security review: commit ${short} is not reviewed${notReviewedWhy(rec, file)}. Run \`${run}\` (Claude Code /security-review of exactly this commit), then push again`, note: "" }; // prettier-ignore
}

/** reviewCheck's stop line alone: "" or one line. @param {GitRun} git @param {PushRange} range
 * @param {string} ref */
export const reviewStop = (git, range, ref) => reviewCheck(git, range, ref).stop;

/** The pre-push gate: each line git gives on stdin (`<local ref> <local sha> <remote ref>
 * <remote sha>`) on its own; a deletion (zero local id) sends nothing; a tag is peeled to its
 * commit. Reads only. @param {string} input @param {string} remote @param {GitRun} git
 * @returns {{ stops: string[], notes: string[] }} */
export function prePushChecks(input, remote, git) {
  /** @type {string[]} */ const stops = [];
  /** @type {string[]} */ const notes = [];
  for (const line of input.split("\n")) {
    const [localRef = "", localSha = "", , remoteSha = ""] = line.trim().split(/\s+/);
    if (!localSha || /^0+$/.test(localSha)) continue;
    const branch = localRef.startsWith("refs/heads/") ? localRef.slice(11) : "";
    const c = reviewCheck(git, { old: remoteSha, remote, branch }, localSha);
    if (c.stop) stops.push(c.stop);
    if (c.note) notes.push(c.note);
  }
  return { stops, notes };
}

/** `node ui/server/cli/security-review.js --push <remote>` from .husky/pre-push: exit 1 on a stop.
 * @param {string} remote */
async function prePushMain(remote) {
  /** @type {Buffer[]} */ const chunks = [];
  for await (const c of /** @type {AsyncIterable<Buffer>} */ (process.stdin)) chunks.push(c);
  const { stops, notes } = prePushChecks(Buffer.concat(chunks).toString("utf8"), remote, gitIn(process.cwd())); // prettier-ignore
  for (const n of notes) console.error(n);
  if (!stops.length) return;
  console.error("✗ push refused by the security review gate (#255):");
  for (const s of stops) console.error(`  • ${s}`);
  process.exit(1);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href &&
  process.argv[2] === "--push"
)
  // prettier-ignore
  await prePushMain(process.argv[3] ?? "origin");
