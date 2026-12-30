// issuekit worktree <N>: where the work on issue N is built. Built in worktrees → a sibling
// worktree of the MAIN checkout on a new issue branch at origin/<base>'s freshly fetched sha;
// `--branch <existing>` → the same place on an existing branch; otherwise the main checkout, when
// it is clean and not behind — on a new issue branch there when the way works on branches (a
// pull-request way with `worktree: false`), on main under push-to-main. Never stashes, resets or
// pulls; the only switch is that new issue branch, made from a clean, current main checkout.
import { existsSync } from "node:fs";
import path from "node:path";
import { ghNode, verbRepos, maybeSwitchUser, plumbMark, str, codeFolder, findConfig, issueKeyOf } from "./issuekit-lib.js"; // prettier-ignore
import { issueNamePart, issueOfBranch } from "../../lib/branch-issue.js";
import { prTarget, noWay, issueBranchName, branchIsForIssue } from "./issuekit-plumb.js";
import { branchDoctrine } from "./issuekit-push.js";
import { checkoutState, gitRunIn } from "./issuekit-checkout.js";
import { waysUseBranches } from "../../lib/ways-of-working.js";
import { shq } from "../../lib/shell.js";
import { findWorkspace, workspaceChild } from "../../lib/workspace.js";
import { cwdInHome, ownListRepoNames } from "../../lib/github-context.js";
import { takeOwnChanges, withoutListed } from "./issuekit-worktree.own.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {ReturnType<typeof gitRunIn>} GitRun */

/**
 * The main worktree of the repo `cwd` is in, also from inside a linked worktree: the first record
 * of `git worktree list --porcelain -z` (git-worktree(1) `list`: "The main worktree is listed
 * first"). A bare repository has no main checkout — `git rev-parse --is-bare-repository` says
 * "true" there, and from a linked worktree of a bare repo the first record carries the `bare`
 * attribute (git-worktree(1) "Porcelain Format") — so both refuse; nothing is ever made in a
 * folder derived from the common git dir. @param {string} cwd @returns {string} */
export function mainCheckout(cwd) {
  const git_ = gitRunIn(cwd);
  const bare = git_(["rev-parse", "--is-bare-repository"]);
  if (bare.status !== 0) throw new Error(`worktree: not in a git repository (${bare.err || bare.out})`); // prettier-ignore
  const refuse = "worktree: a bare repository has no main checkout to build from; nothing made";
  if (bare.out.trim() === "true") throw new Error(refuse);
  const first = worktreeRecords(git_)[0] ?? [];
  if (first.includes("bare")) throw new Error(refuse);
  const head = first[0] ?? "";
  if (!head.startsWith("worktree ")) throw new Error(`worktree: git worktree list gave no main worktree`); // prettier-ignore
  return head.slice("worktree ".length);
}

/** The records of `git worktree list --porcelain -z`, each a list of its fields (`worktree <path>`,
 * `HEAD <sha>`, `branch refs/heads/<name>`, `bare`, …); a record ends at an empty field
 * (git-worktree(1) "Porcelain Format"). Throws when git fails. @param {GitRun} git_
 * @returns {string[][]} */
function worktreeRecords(git_) {
  const list = git_(["worktree", "list", "--porcelain", "-z"]);
  if (list.status !== 0) throw new Error(`worktree: git worktree list: ${list.err || `exit ${list.status}`}`); // prettier-ignore
  /** @type {string[][]} */ const records = [[]];
  for (const f of list.out.split("\0")) {
    if (f) records[records.length - 1]?.push(f);
    else if (records.at(-1)?.length) records.push([]);
  }
  return records.filter((r) => r.length);
}

/** The worktree of the repo `cwd` is in whose checked-out branch is `branch`, or null when no
 * worktree has it checked out. @param {string} cwd @param {string} branch @returns {string | null} */
export function worktreeOfBranch(cwd, branch) {
  const rec = worktreeRecords(gitRunIn(cwd)).find((r) => r.includes(`branch refs/heads/${branch}`));
  return rec?.[0]?.startsWith("worktree ") ? rec[0].slice("worktree ".length) : null;
}

/** The sibling worktree path of issue `num`: `<parent of main>/<basename of main>-<num>`; for a
 * repo key `x#N` (#265: given, or this run's `issueKeyOf`) `<basename of main>-x-N`.
 * @param {string} main @param {string | number} num @returns {string} */
export function worktreePath(main, num) {
  return path.join(path.dirname(main), `${path.basename(main)}-${issueNamePart(issueKeyOf(num))}`);
}

/** The sibling worktree paths issue `num` may have beside `main`: its own (`worktreePath`) and, in
 * the home of a repo key `x#N` (`inHome`, #283), the number's `<basename of main>-N` too, where
 * `N` names that issue. @param {string} main @param {string | number} num @param {boolean} [inHome]
 * @returns {string[]} */
export function worktreePaths(main, num, inHome = false) {
  const own = worktreePath(main, num);
  const n = /#(\d+)$/.exec(issueKeyOf(num))?.[1];
  return inHome && n ? [own, path.join(path.dirname(main), `${path.basename(main)}-${n}`)] : [own];
}

/** Where the work on an issue is built under the way `ways` (`branchDoctrine`): "worktree" — a
 * sibling worktree per issue; "branch" — the main checkout on the issue's branch (a pull-request
 * way with `worktree: false`); "main" — the main checkout on the base (push-to-main). The one
 * decision `issuekit worktree` and the library's change folder (change-folder.js) both read.
 * @param {NonNullable<ReturnType<typeof branchDoctrine>>} ways @returns {"worktree" | "branch" | "main"} */
export function buildPlace(ways) {
  if (ways.worktrees) return "worktree";
  return waysUseBranches({ way: ways.model, main: ways.prod, goLive: "none" }) ? "branch" : "main";
}

/** How every work branch of issue `num` starts (`issueBranchName` without a title, so
 * `<prefix>/<num>-`), the prefix from the `.issuekit.json` found from `dir`.
 * @param {string | number} num @param {string} dir @returns {string} */
export const issueBranchStart = (num, dir) =>
  issueBranchName(num, "", findConfig(dir)?.cfg.branchPrefix ?? "fix");

/** Run git in the main checkout; a failure throws with git's own words.
 * @param {GitRun} git_ @param {string[]} args @returns {string} */
function gitOrThrow(git_, args) {
  const r = git_(args);
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.err || r.out || `exit ${r.status}`}`); // prettier-ignore
  return r.out.trim();
}

/** Does a local branch `name` exist? @param {GitRun} git_ @param {string} name */
const hasLocal = (git_, name) =>
  git_(["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]).status === 0;

/** Does origin have branch `name`? ls-remote exit 0 = yes, 2 = no, anything else throws.
 * @param {GitRun} git_ @param {string} name @returns {boolean} */
function hasRemote(git_, name) {
  const r = git_(["ls-remote", "--exit-code", "--heads", "origin", name]);
  if (r.status === 0) return true;
  if (r.status === 2) return false;
  throw new Error(`worktree: could not ask origin for ${name} (${r.err || `exit ${r.status}`})`);
}

/** The main checkout's uncommitted entries as indented lines. @param {string[]} dirty */
const entries = (dirty) => dirty.map((d) => `  ${d}`).join("\n");

/** The fetched base, pinned: origin/<base>'s sha from the ONE fetch of checkoutState (explicit
 * refspec, so a narrowed `remote.origin.fetch` cannot leave it stale). Throws when origin has no
 * such branch or the fetch failed. @param {GitRun} git_ @param {string} base */
function pinnedBase(git_, base) {
  const state = checkoutState("origin", base, git_, { pin: true });
  if (state.fetchError) throw new Error(`worktree: nothing made — ${state.fetchError}`);
  if (state.absent || !state.sha) throw new Error(`worktree: nothing made — origin has no branch ${base}`); // prettier-ignore
  return { ...state, sha: state.sha };
}

/** Refuse when the issue branch exists, locally or on origin. @param {GitRun} git_
 * @param {string} name @param {string | number} num */
function refuseExisting(git_, name, num) {
  if (hasLocal(git_, name) || hasRemote(git_, name))
    throw new Error(`worktree: branch ${name} already exists; nothing made. Check it out with: issuekit worktree ${num} --branch ${name}`); // prettier-ignore
}

/** The issue branch name from the issue title, read on the ISSUES repo (`verbRepos`: `worktree`
 * is a code verb, so a `--repo` naming another repo was refused before anything ran).
 * @param {string | number} num @param {Flags} flags */
function issueName(num, flags) {
  const issues = verbRepos(flags, process.cwd(), "worktree").issues;
  const issue = ghNode(["issue", "view", String(num), "-R", issues, "--json", "title"]);
  return issueBranchName(num, issue.title ?? "");
}

/** Behaviour 1: a new issue branch at the pinned origin/<base> sha in the sibling worktree.
 * @param {string | number} num @param {Flags} flags @param {string} main @param {string} base */
function newWorktree(num, flags, main, base) {
  const git_ = gitRunIn(main);
  const [target = "", alias] = worktreePaths(main, num, cwdInHome(issueKeyOf(num), main));
  const name = issueName(num, flags);
  const state = pinnedBase(git_, base);
  if (existsSync(target))
    throw new Error(`worktree: ${target} already exists; nothing made. For an existing branch: issuekit worktree ${num} --branch ${name}`); // prettier-ignore
  // #283: in its home the work may already be in the number's worktree: one issue, one worktree.
  if (alias && existsSync(alias))
    throw new Error(`worktree: ${alias} already holds the work of issue ${issueKeyOf(num)} under its number; nothing made. Build there, or remove it first.`); // prettier-ignore
  refuseExisting(git_, name, num);
  gitOrThrow(git_, ["worktree", "add", "-b", name, target, state.sha]);
  plumbMark("worktree");
  console.log(`worktree: ${target}`);
  console.log(`branch ✓ ${name}  (from origin/${base} @ ${state.sha})`);
  // The changes of the repo's own folder waiting for the next real issue go along (#334).
  for (const line of takeOwnChanges({ main, target, issue: issueKeyOf(num) })) console.log(line);
  if (state.dirty.length)
    console.log(`FYI — the main checkout ${main} has uncommitted entries (not touched):\n${entries(state.dirty)}`); // prettier-ignore
}

/** A branch only this clone has (origin has none), with no upstream, must be named for the issue
 * (`branchIsForIssue`), so Publish may later set its upstream (#177); else throw with the rename.
 * @param {GitRun} git_ @param {string | number} num @param {string} branch */
function refuseUnnamed(git_, num, branch) {
  if (branchIsForIssue(branch, num)) return;
  if (upstreamOf(git_, branch).short) return;
  const name = issueBranchName(num, branchSlug(branch));
  throw new Error(`worktree: ${branch} exists only here, has no upstream and is not named for issue ${num} (<prefix>/${issueNamePart(issueKeyOf(num))}-…), so Publish could not push it; nothing made. Rename it first: git branch -m ${shq(branch)} ${shq(name)}`); // prettier-ignore
}

/** The words of a branch's last segment after the issue it is named for: `N-` or, for a repo key
 * (`issueOfBranch` with the repos that keep their own issue lists, `ownListRepoNames`, #265),
 * `x-N-`, dropped. A shared-list workspace, a one-repo project or a broken manifest: only `N-`.
 * @param {string} branch @param {string} [cwd] where the workspace is read @returns {string} */
export function branchSlug(branch, cwd = process.cwd()) {
  const last = branch.split("/").at(-1) ?? "";
  const named = issueOfBranch(branch, ownListRepoNames(cwd));
  const part = named ? `${issueNamePart(named)}-` : "";
  return part && last.toLowerCase().startsWith(part) ? last.slice(part.length) : last.replace(/^\d+-/, ""); // prettier-ignore
}

/** Is origin known NOT to have `name` (ls-remote exit 2)? An unanswered ask (hasRemote throws)
 * is not known, so the branch goes on as before #177. @param {GitRun} git_ @param {string} name */
function originLacks(git_, name) {
  try {
    return !hasRemote(git_, name);
  } catch {
    return false;
  }
}

/** The upstream of local branch `branch`: its short name (`origin/develop`) and the branch it
 * names on that remote (`develop`, from `%(upstream:remoteref)`, git-for-each-ref(1)); both ""
 * when it has none. @param {GitRun} git_ @param {string} branch */
function upstreamOf(git_, branch) {
  const r = git_(["for-each-ref", "--format=%(upstream:short)%00%(upstream:remoteref)", `refs/heads/${branch}`]); // prettier-ignore
  const [short = "", ref = ""] = r.status === 0 ? r.out.trim().split("\0") : [];
  return { short, ref: ref.replace(/^refs\/heads\//, "") };
}

/** The base branches: the way's main and develop, plus main, master and develop.
 * @param {string} dir @returns {Set<string>} */
function baseNames(dir) {
  const ways = branchDoctrine(dir);
  const bases = new Set(["main", "master", "develop"]);
  for (const b of [ways?.dev, ways?.prod]) if (b) bases.add(b);
  return bases;
}

/** An issue branch never follows a base (#197): when local `branch` is not itself a base and its
 * upstream is a base on any remote, unset that upstream and check it is gone. A branch checked out
 * in a worktree (the main checkout's own) is never touched. Returns the removed upstream, or "".
 * @param {GitRun} git_ @param {string} branch @param {string} main @param {Set<string>} bases */
function unlinkBase(git_, branch, main, bases) {
  if (bases.has(branch)) return "";
  const up = upstreamOf(git_, branch);
  if (!up.ref || !bases.has(up.ref) || worktreeOfBranch(main, branch)) return "";
  gitOrThrow(git_, ["branch", "--unset-upstream", branch]);
  if (upstreamOf(git_, branch).short)
    throw new Error(`worktree: ${branch} still follows the base branch ${up.short} after git branch --unset-upstream; nothing made`); // prettier-ignore
  return up.short;
}

/** Behaviour 2: an existing branch in the sibling worktree, for git surgery.
 * @param {string | number} num @param {string} branch @param {string} main @param {string} dir */
function existingWorktree(num, branch, main, dir) {
  const git_ = gitRunIn(main);
  const target = worktreePath(main, num);
  if (existsSync(target)) throw new Error(`worktree: ${target} already exists; nothing made`);
  const local = hasLocal(git_, branch);
  const fetch = git_(["fetch", "origin", branch]);
  if (fetch.status !== 0 && !local)
    throw new Error(`worktree: nothing made — could not fetch origin/${branch} (${fetch.err.trim() || `exit ${fetch.status}`})`); // prettier-ignore
  const unlinked = local ? unlinkBase(git_, branch, main, baseNames(dir)) : "";
  if (local && !unlinked && originLacks(git_, branch)) refuseUnnamed(git_, num, branch);
  const args = local
    ? ["worktree", "add", target, branch]
    : ["worktree", "add", "-b", branch, target, `origin/${branch}`];
  gitOrThrow(git_, args);
  plumbMark("worktree");
  if (unlinked)
    console.log(`upstream ✗ removed: ${branch} no longer follows the base branch ${unlinked} (an issue branch never follows a base)`); // prettier-ignore
  console.log(`worktree: ${target}`);
  console.log(`branch ✓ ${branch}  (${local ? "the local branch" : `from origin/${branch}`} @ ${gitOrThrow(git_, ["rev-parse", "--short", branch])})`); // prettier-ignore
}

/** Before the issue branch is cut in the main checkout: HEAD attached to `refs/heads/<base>` and
 * exactly the pinned sha (not ahead, not behind). Returns why not, with what to do, or "".
 * @param {GitRun} git_ @param {string | number} num @param {string} base @param {string} sha
 * @param {number} ahead @param {number} behind HEAD against origin/<base> (checkoutState); behind
 * is left to the caller's pull --ff-only stop */
function headAtBase(git_, num, base, sha, ahead, behind) {
  const sym = git_(["symbolic-ref", "-q", "HEAD"]);
  const ref = sym.status === 0 ? sym.out.trim() : "";
  if (!ref) return `HEAD is detached; switch to ${base} first (git switch ${base})`;
  if (ref !== `refs/heads/${base}`) {
    const on = ref.replace(/^refs\/heads\//, "");
    return `HEAD is on ${on}, not ${base}; finish or publish that issue, then git switch ${base}; or build issue ${num} on an existing branch in its own worktree: issuekit worktree ${num} --branch <branch>`; // prettier-ignore
  }
  if (ahead > 0) return `${base} has ${ahead} local commit(s) not on origin/${base}; publish or drop them first`; // prettier-ignore
  const head = git_(["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
  if (!behind && (head.status !== 0 || head.out.trim() !== sha))
    return `HEAD is not origin/${base} @ ${sha}; bring ${base} level with origin/${base} first`; // prettier-ignore
  return "";
}

/** A way on branches, before the issue branch is cut in the main checkout: the branch must not
 * exist and HEAD must sit on the pinned base; else throw, nothing changed.
 * @param {GitRun} git_ @param {{ num: string | number, name: string, main: string, base: string,
 *   sha: string, ahead: number | null, behind: number | null }} s */
function branchReady(git_, s) {
  refuseExisting(git_, s.name, s.num);
  const where = headAtBase(git_, s.num, s.base, s.sha, s.ahead ?? 0, s.behind ?? 0);
  if (where) throw new Error(`worktree: not ready to build in ${s.main} — ${where}; nothing changed`); // prettier-ignore
}

/** Behaviour 3: no worktrees — the main checkout, when clean and not behind the pinned
 * origin/<base>. A way that works on branches gets its issue branch there, at the pinned sha
 * (`git switch -c`); push-to-main makes no branch.
 * @param {string | number} num @param {Flags} flags @param {string} main @param {string} base
 * @param {boolean} branches */
function mainCheckoutReady(num, flags, main, base, branches) {
  const git_ = gitRunIn(main);
  const name = branches ? issueName(num, flags) : "";
  const state = branches ? pinnedBase(git_, base) : checkoutState("origin", base, git_);
  if (state.fetchError) throw new Error(`worktree: ${state.fetchError}`);
  if (branches && state.sha) branchReady(git_, { num, name, main, base, ...state, sha: state.sha });
  const stops = [];
  // The listed changes of the repo's own folder (#334) are built here with the issue: no stop.
  const dirty = withoutListed(main, state.dirty);
  if (dirty.length) stops.push(`the main checkout has uncommitted entries:\n${entries(dirty)}`);
  if ((state.behind ?? 0) > 0)
    stops.push(`it is ${state.behind} commit(s) behind origin/${base}; bring it up to date: git -C ${main} pull --ff-only`); // prettier-ignore
  if (stops.length)
    throw new Error(`worktree: not ready to build in ${main} — ${stops.join("\n")}`);
  if (branches && state.sha) {
    gitOrThrow(git_, ["switch", "-c", name, state.sha]);
    plumbMark("worktree");
    console.log(`branch: ${name}  (from origin/${base} @ ${state.sha})`);
  }
  console.log(`build in the main checkout: ${main}`);
}

/** At the parent of a workspace of 2+ repos (in no child, nor a linked worktree of one): which
 * repo is meant is not known, so refuse, naming the repos to run it in (#198).
 * @param {string} dir the code folder */
function refuseParent(dir) {
  const ws = findWorkspace(dir);
  // Only the parent itself: another repo that sits inside the workspace folder is run as before.
  if (!ws || path.resolve(dir) !== path.resolve(ws.root) || workspaceChild(ws, dir)) return;
  const repos = ws.repos.map((r) => `${r.name} (${r.dir})`).join(", ");
  throw new Error(`worktree: ${dir} is the parent of a workspace of ${ws.repos.length} repos (${ws.file}), so which repo the issue is built in is not known; nothing made. Run it inside one of: ${repos}`); // prettier-ignore
}

/** The commit `rev` names in the main checkout (`rev-parse --verify --quiet <rev>^{commit}`), or ""
 * when none. @param {GitRun} git_ @param {string} rev @returns {string} */
function commitOf(git_, rev) {
  const r = git_(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`]);
  return r.status === 0 ? r.out.trim() : "";
}

/** `--at <sha>` (#215): the Proof's detached worktree `<main>-<N>-proof` at that commit, fetched
 * from origin first when this clone does not have it yet. No branch is made or moved.
 * @param {string | number} num @param {string} at @param {string} main */
function proofWorktree(num, at, main) {
  const git_ = gitRunIn(main);
  const target = worktreePath(main, `${issueKeyOf(num)}-proof`);
  if (existsSync(target))
    throw new Error(`worktree: ${target} already exists; nothing made. A helper agent deletes it, never the main session (git -C ${shq(main)} worktree remove --force ${shq(target)}); then run this again`); // prettier-ignore
  let sha = commitOf(git_, at);
  if (!sha) {
    git_(["fetch", "--quiet", "origin"]);
    sha = commitOf(git_, at);
  }
  if (!sha)
    throw new Error(`worktree: ${at} is not a commit in ${main}, also after git fetch origin; nothing made. Give the full sha of the landed commit`); // prettier-ignore
  gitOrThrow(git_, ["worktree", "add", "--detach", target, sha]);
  plumbMark("worktree");
  console.log(`worktree: ${target}`);
  console.log(`detached ✓ at ${sha}`);
  console.log(`a helper agent deletes it as its last step, also on an early stop: git -C ${shq(main)} worktree remove --force ${shq(target)}`); // prettier-ignore
}

/** The commit `--at` names, undefined when `--at` is not given. A given `--at` with no commit (bare,
 * empty, or followed by an option) is refused, so it never falls through to the issue worktree.
 * @param {Flags} flags @returns {string | undefined} */
function atOf(flags) {
  if (flags.at === undefined) return undefined;
  const at = str(flags.at)?.trim();
  if (!at || at.startsWith("-"))
    throw new Error("worktree: --at needs the commit to check out; nothing made. Write it as worktree <issue#> --at <full sha of the landed commit>"); // prettier-ignore
  return at;
}

/** At the parent of a one-child workspace: as run inside that child (`codeFolder`).
 * @param {string[]} pos @param {Flags} flags */
export function cmdWorktree(pos, flags) {
  const at = atOf(flags); // a bad --at is refused before any git
  const dir = codeFolder(process.cwd());
  refuseParent(dir);
  if (str(flags.repo)) verbRepos(flags, process.cwd(), "worktree"); // the --repo rule, before any git
  maybeSwitchUser(flags, { cwd: dir });
  const num = pos[0] ?? "";
  if (!/^\d+$/.test(num))
    throw new Error("worktree usage: worktree <issue#> [--branch <existing> | --at <sha>] [--base B]"); // prettier-ignore
  const branch = str(flags.branch);
  if (at && branch)
    throw new Error(`worktree: --at and --branch go apart (--at <sha> checks out a commit for Proof, --branch <name> a branch to build on); nothing made. Run it with one of them`); // prettier-ignore
  const main = mainCheckout(dir);
  if (at) {
    proofWorktree(num, at, main);
    return;
  }
  if (branch) {
    existingWorktree(num, branch, main, dir);
    return;
  }
  const ways = branchDoctrine(dir);
  if (!ways) throw new Error(`worktree: ${noWay()}.`);
  const base = prTarget(flags, ways);
  const place = buildPlace(ways);
  if (place === "worktree") newWorktree(num, flags, main, base);
  else mainCheckoutReady(num, flags, main, base, place === "branch");
}
