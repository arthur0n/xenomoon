// An update lands as a real merge (#236 slice 4). A pull request, or a promote, that brings base
// repo commits (an update merge of base-repo.js in its range) goes in only as a merge commit: never
// squash, never rebase, also when the project's `mergeMethod` is squash. Before the merge GitHub is
// read: the repo's `allow_merge_commit`, the branch rules (`rules/branches/<b>`: merge queue method,
// allowed merge methods, required linear history) and the classic branch protection. A rule against
// a real merge, or one that cannot be read, stops it and names the rule. After the merge the landed
// commit must have two parents and hold each base commit, else it says so and no issue moves.
// Everything goes through the gh calls issuekit already makes (issuekit-remote.js `gh`).
import { gh } from "./issuekit-remote.js";
import { updateMergeOf } from "./base-repo.js";
import { parseObject } from "./issuekit-lib.js";

/** @typedef {import("./base-repo.js").UpdateMerge} UpdateMerge */
/** @typedef {Record<string, unknown>} Obj */

/** The first non-empty line of a failed call. @param {{ status: number, out: string, err: string }} r */
const why = (r) => (r.err || r.out).split("\n").find((l) => l.trim())?.trim() ?? `exit ${r.status}`; // prettier-ignore

/** @param {unknown} e */
const msg = (e) => (e instanceof Error ? e.message : String(e));

/** `v` as an object, or null. @param {unknown} v @returns {Obj | null} */
const asObj = (v) => (v && typeof v === "object" && !Array.isArray(v) ? /** @type {Obj} */ (v) : null); // prettier-ignore

/** `v` as a list of strings, or null. @param {unknown} v @returns {string[] | null} */
const asStrings = (v) =>
  Array.isArray(v) && v.every((s) => typeof s === "string") ? /** @type {string[]} */ (v) : null;

/** `gh api <path> [...more]`'s output. THROWS, naming `what`, when the call fails.
 * @param {string} path @param {string[]} more @param {string} what */
function apiOut(path, more, what) {
  const r = gh(["api", path, ...more], { allowFail: true });
  if (r.status !== 0) throw new Error(`${what} cannot be read (${why(r)})`);
  return r.out;
}

/** One JSON value per line (`--jq '.[] | tojson'`). THROWS, naming `what`, on a broken line.
 * @param {string} out @param {string} what @returns {unknown[]} */
function jsonLines(out, what) {
  return out
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => {
      try {
        return /** @type {unknown} */ (JSON.parse(l));
      } catch {
        throw new Error(`${what} cannot be read (not JSON: ${l.slice(0, 60)})`);
      }
    });
}

/** The update merges a pull request brings: each of its commits read through slice 3's
 * updateMergeOf. THROWS when the commits cannot be read (the caller stops: an update must never be
 * squashed because its commits went unread). @param {string} repo @param {string | number} num
 * @returns {UpdateMerge[]} */
export function prUpdateMerges(repo, num) {
  const what = `the commits of PR #${num}`;
  const jq = ".[] | {sha, parents: [.parents[].sha], message: .commit.message} | tojson";
  const out = apiOut(`repos/${repo}/pulls/${num}/commits`, ["--paginate", "--jq", jq], what);
  /** @type {UpdateMerge[]} */ const merges = [];
  for (const line of jsonLines(out, what)) {
    const c = asObj(line);
    const parents = asStrings(c?.parents);
    if (typeof c?.sha !== "string" || !parents || typeof c.message !== "string")
      throw new Error(`${what} cannot be read (a commit with no sha, parents or message)`);
    const m = updateMergeOf({ sha: c.sha, parents, message: c.message });
    if (m) merges.push(m);
  }
  return merges;
}

/** The rule of one branch rule (`rules/branches/<b>` entry) against a real merge, or "".
 * @param {Obj} rule @param {string} where */
function ruleStop(rule, where) {
  const p = asObj(rule.parameters) ?? {};
  const method = typeof p.merge_method === "string" ? p.merge_method : "unreadable";
  if (rule.type === "merge_queue" && method !== "MERGE")
    return `${where} has a merge queue whose merge method is ${method}, not MERGE`;
  const allowed = asStrings(p.allowed_merge_methods);
  if (rule.type === "pull_request" && allowed && !allowed.includes("merge"))
    return `${where} allows only the merge methods ${allowed.join(", ") || "(none)"}, not merge`;
  if (rule.type === "required_linear_history") return `${where} requires a linear history`;
  return "";
}

/** The repo setting: a stop when `allow_merge_commit` is not true. @param {string} repo */
function repoSettingStops(repo) {
  const s = parseObject(apiOut(`repos/${repo}`, [], `the repo settings of ${repo}`));
  if (typeof s?.allow_merge_commit !== "boolean")
    return [`the repo setting allow_merge_commit of ${repo} cannot be read`];
  return s.allow_merge_commit ? [] : [`the repo setting allow_merge_commit of ${repo} is false: GitHub refuses a merge commit (the owner turns on "Allow merge commits")`]; // prettier-ignore
}

/** The rulesets on `branch`: a stop per rule against a real merge. @param {string} repo @param {string} branch */
function branchRuleStops(repo, branch) {
  const what = `the branch rules of ${branch} (repos/${repo}/rules/branches/${branch})`;
  const out = apiOut(`repos/${repo}/rules/branches/${branch}`, ["--paginate", "--jq", ".[] | tojson"], what); // prettier-ignore
  const rules = jsonLines(out, what).map(asObj);
  /** @type {string[]} */ const stops = [];
  for (const r of rules) {
    if (typeof r?.type !== "string")
      throw new Error(`${what} cannot be read (a rule with no type)`);
    const s = ruleStop(r, `the branch rule ${r.type} on ${branch}`);
    if (s) stops.push(s);
  }
  return stops;
}

/** The classic protection of `branch`: a stop when it requires a linear history. "Branch not
 * protected" is no protection; any other failure is unreadable. @param {string} repo @param {string} branch */
function protectionStops(repo, branch) {
  const r = gh(["api", `repos/${repo}/branches/${branch}/protection`], { allowFail: true });
  if (r.status !== 0) {
    if (/Branch not protected/i.test(`${r.err}\n${r.out}`)) return [];
    throw new Error(`the branch protection of ${branch} cannot be read (${why(r)})`);
  }
  const p = parseObject(r.out);
  if (!p) throw new Error(`the branch protection of ${branch} cannot be read (not JSON)`);
  return asObj(p.required_linear_history)?.enabled === true
    ? [`the branch protection of ${branch} requires a linear history`]
    : [];
}

/** What stops a real merge into `branch` of `repo`: every rule against it, named, or the one that
 * cannot be read. [] when a merge commit may land. @param {string} repo @param {string} branch
 * @returns {string[]} */
export function realMergeStops(repo, branch) {
  /** @type {string[]} */ const stops = [];
  for (const read of [repoSettingStops, branchRuleStops, protectionStops]) {
    try {
      stops.push(...read(repo, branch));
    } catch (e) {
      stops.push(msg(e));
    }
  }
  const tail = "; an update goes in only as a real merge, never squashed";
  return stops.map((s) => `${s}${tail}`);
}

/**
 * The merge plan of `pr merge` for pull request `num` into `into`: a pull request with no base
 * commits keeps `method` and reads no rules; one with base commits (an update) gets method merge,
 * refuses an asked `--method` squash or rebase, and carries the stops of realMergeStops. Its commits
 * unreadable: a stop. @param {{ repo: string, num: string | number, into: string, method: string,
 * asked: string | undefined }} pr @returns {{ method: string, bases: string[], stops: string[] }} */
export function prMergePlan({ repo, num, into, method, asked }) {
  /** @type {UpdateMerge[]} */ let merges;
  try {
    merges = prUpdateMerges(repo, num);
  } catch (e) {
    return { method, bases: [], stops: [`${msg(e)}: whether it brings base repo commits is unknown, so it is not merged`] }; // prettier-ignore
  }
  if (!merges.length) return { method, bases: [], stops: [] };
  const bases = merges.map((m) => m.base);
  if (asked && asked !== "merge")
    return { method, bases, stops: [`PR #${num} brings base repo commits (an update), which go in only as a real merge: --method ${asked} is refused for it`] }; // prettier-ignore
  return { method: "merge", bases, stops: realMergeStops(repo, into) };
}

/** Why the landed commit `landed` is no real merge holding every base commit of `bases`, or [].
 * @param {string} repo @param {string} landed @param {string[]} bases @returns {string[]} */
export function landedStops(repo, landed, bases) {
  if (!landed) return ["the landed commit cannot be read"];
  try {
    const what = `the landed commit ${landed.slice(0, 7)}`;
    const out = apiOut(`repos/${repo}/commits/${landed}`, ["--jq", "[.parents[].sha] | tojson"], what); // prettier-ignore
    const parents = asStrings(jsonLines(out, what)[0]);
    if (!parents) throw new Error(`${what} cannot be read (no parents)`);
    if (parents.length !== 2)
      return [`${what} has ${parents.length} parent(s), not two: the update did not land as a real merge`]; // prettier-ignore
    const missing = bases.filter((b) => {
      const s = apiOut(`repos/${repo}/compare/${b}...${landed}`, ["--jq", ".status"], `compare ${b.slice(0, 7)}...${landed.slice(0, 7)}`).trim(); // prettier-ignore
      return s !== "ahead" && s !== "identical";
    });
    return missing.map((b) => `${what} does not hold the base commit ${b.slice(0, 7)}`);
  } catch (e) {
    return [msg(e)];
  }
}

/** The commit a merged pull request landed as (`mergeCommit`), or "" when it cannot be read.
 * @param {string} repo @param {string | number} num */
export function prLandedCommit(repo, num) {
  const r = gh(["pr", "view", String(num), "-R", repo, "--json", "mergeCommit", "--jq", ".mergeCommit.oid"], { allowFail: true }); // prettier-ignore
  return r.status === 0 && /^[0-9a-f]{40}$/.test(r.out.trim()) ? r.out.trim() : "";
}

/** Print that the merge landed wrong and exit 1, so no issue moves (no board line is printed).
 * @param {string} what what was merged @param {string[]} stops */
export function refuseLanded(what, stops) {
  console.error(`STOP ✗ — ${what} was merged, but the update did not land as a real merge; no issue moves:`); // prettier-ignore
  for (const s of stops) console.error(`  • ${s}`);
  console.error("  The owner checks the landed commit on GitHub before any issue moves.");
  process.exit(1);
}
