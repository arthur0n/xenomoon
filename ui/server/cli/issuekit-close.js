// issuekit — a delivery closes at Proof (#202): `close` and `resolve --close` read the issue's open
// flow and refuse before anything is written while it has not reached Proof. The board read is the
// one of the project that owns the issue's repo, wherever the command runs: this folder's project,
// and every project the install registry lists. A board that cannot be read closes nothing.
// Open as before: an issue with no open flow (a terminal session, a project not in the hub), and the
// flow's own closes that are no delivery (plugin/docs/flow/README.md): `close --reason "not planned"`
// at any step, a plain `close` before Contract (flow-machine.js closedStep).
import { existsSync } from "node:fs";
import { readProjectBoardChecked } from "../../lib/board-read.js";
import { findOpenFlow } from "../../lib/flow-key.js";
import { ownListRepos, resolveGithubContext } from "../../lib/github-context.js";
import { issueLabel, parseIssueRef } from "../../lib/issue-ref.js";
import { resolveProjectDir } from "../../lib/project-settings.js";
import { gitRemoteSlug, githubSlug } from "../../lib/workspace.js";
import { closedStep, fromLegacyTitle, where } from "../features/tasks/flow-machine.js";
import { codeFolder, findConfig, issueKeyOf, resolveRepo, str } from "./issuekit-lib.js";
import { stateDirOf } from "./issuekit-record.js";
import { boardIsOf } from "./issuekit-record.tests.js";
import { registeredProjectDirs } from "./known-projects.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("../../lib/types.js").FlowState} FlowState */
/** `early`: the close may be the flow's own early close, before Contract; `anyStep`: it is no
 * delivery and closes at any step, once the board could be read.
 * @typedef {{ verb: string, num: string | number, repo: string, cwd: string, flags: Flags,
 *   early?: boolean, anyStep?: boolean }} CloseAsk */

/** An issue's address on GitHub. */
const ISSUE_URL =
  /^https?:\/\/(?:www\.)?github\.com\/([^/\s]+\/[^/\s]+)\/issues\/([1-9]\d*)\/?(?:[?#]\S*)?$/i;

/** `owner/name` of a repo in any form gh takes, without a `.git` ending. THROWS on another form: its board is not known.
 * @param {string} repo @returns {string} */
function plainRepo(repo) {
  const slug = (githubSlug(repo) ?? repo).replace(/\.git$/i, "");
  if (/^[\w.-]+\/[\w.-]+$/.test(slug)) return slug;
  throw new Error(`"${repo}" does not name a repo as owner/name. Nothing was closed.`);
}

/** The issue `close` acts on: its number and repo, from a number or from its address on GitHub.
 * THROWS for anything else, and for a `--repo` other than the address's.
 * @param {string | number} num @param {Flags} flags @param {string} cwd
 * `flags`: with the address's repo as its `--repo`.
 * @returns {{ num: string, repo: string, flags: Flags }} */
export function closeTarget(num, flags, cwd) {
  const url = ISSUE_URL.exec(String(num).trim());
  const flagRepo = str(flags.repo);
  if (url?.[1] && url[2]) {
    const repo = plainRepo(url[1]);
    if (flagRepo && plainRepo(flagRepo).toLowerCase() !== repo.toLowerCase())
      throw new Error(`close: ${String(num)} is in ${repo}; --repo ${flagRepo} names another repo: drop the flag. Nothing was closed.`); // prettier-ignore
    return { num: url[2], repo, flags: { ...flags, repo } };
  }
  const ref = parseIssueRef(num);
  if (!ref || ref.repo)
    throw new Error(`close: "${String(num)}" is not an issue number or an issue address (https://github.com/<owner>/<repo>/issues/<N>). Nothing was closed.`); // prettier-ignore
  return { num: ref.number, repo: plainRepo(resolveRepo(flags, cwd)), flags };
}

/** Did the flow reach Proof: at it, or on the owner's wait entered from it (the result card)?
 * @param {FlowState} s */
const atProof = (s) => s.at === "proof" || (s.at === "waiting-owner" && s.from === "proof");

/** The keys under which the board of the project at `dir` holds issue `n` of `repo`; none when the
 * project's issues are elsewhere. THROWS when the project's settings cannot be read.
 * @param {string} dir @param {string} repo @param {string} n @returns {string[]} */
function keysAt(dir, repo, n) {
  const same = (/** @type {string | null | undefined} */ r) => r?.toLowerCase() === repo.toLowerCase(); // prettier-ignore
  const own = ownListRepos(dir);
  if (own.length) return own.filter((r) => same(r.slug)).flatMap((r) => [`${r.name}#${n}`, n]);
  const ctx = resolveGithubContext(codeFolder(dir), { config: findConfig, remoteRepo: gitRemoteSlug }); // prettier-ignore
  return same(ctx.issuesRepo) ? [n] : [];
}

/** The boards that may hold the issue: a project's folder and the issue's keys there. This folder's
 * project comes first. When the issue is this project's own, another project or a registry that
 * cannot be read does not count; else it THROWS, since the issue's board is then not known.
 * @param {CloseAsk} a @param {string} repo @param {string} n
 * @returns {{ dir: string, keys: string[] }[]} */
function boardsOf({ cwd, flags }, repo, n) {
  const here = stateDirOf(cwd);
  const mine = boardIsOf(flags, cwd, repo);
  // The key the board holds for this repo first: an address passes no key resolver (issuekit-issue-ref.js).
  const keys = [...new Set([...keysAt(here, repo, n), ...(mine ? [issueKeyOf(n)] : [])])];
  const found = [{ dir: here, keys }];
  const own = mine && resolveProjectDir(cwd) !== "";
  const tolerant = (/** @type {() => void} */ read) => {
    try {
      read();
    } catch (e) {
      if (!own) throw new Error(`the project that owns ${repo} is not known: ${e instanceof Error ? e.message : String(e)}. Nothing was written.`, { cause: e }); // prettier-ignore
    }
  };
  /** @type {string[]} */ let dirs = [];
  tolerant(() => {
    dirs = registeredProjectDirs().filter((d) => d !== here && existsSync(d));
  });
  for (const dir of dirs) tolerant(() => found.push({ dir, keys: keysAt(dir, repo, n) }));
  return found.filter((b) => b.keys.length > 0);
}

/** Why an open flow at `state` keeps the issue open, and what closes it.
 * @param {CloseAsk} a @param {string} key @param {FlowState | null | undefined} state @param {string} at
 * @param {string} close the command that closes it */
function refusal({ verb }, key, state, at, close) {
  const step = `${verb} ${issueLabel(key)}: ${issueLabel(key)} is at ${at}`;
  if (state && closedStep(state))
    return `${step}, before Contract, where nothing was delivered yet: \`${close}\` closes it here; \`resolve\` without --close logs the cause. Nothing was written.`; // prettier-ignore
  return `${step}, and Proof closes it. At Proof, after its proof record: \`${close}\`. Nothing was written.`; // prettier-ignore
}

/** Throws when a board holds an open flow of the issue that has not reached Proof, or cannot be
 * read. @param {CloseAsk} a `repo`: the issue's repo */
export function assertMayClose(a) {
  const repo = plainRepo(a.repo);
  const n = String(a.num);
  boardsOf(a, repo, n).forEach(({ dir, keys }) => {
    const elsewhere = dir !== stateDirOf(a.cwd);
    const board = readProjectBoardChecked(dir);
    if (!board.ok)
      throw new Error(
        `${a.verb} ${issueLabel(keys[0] ?? n)}: the task board cannot be read, so the issue's step is not known. Repair or restore ${elsewhere ? `${dir}/` : ""}.xenomoon/tasks.json, then run it again. Nothing was written.`,
      );
    if (a.anyStep) return;
    for (const key of keys) {
      const task = findOpenFlow(board.tasks, key);
      if (!task) continue;
      const state = task.flow ?? fromLegacyTitle(task.title);
      if (state && (atProof(state) || (a.early && closedStep(state)))) continue;
      const close = elsewhere ? `issuekit close ${n} --repo ${repo}` : `issuekit close ${key}`;
      throw new Error(refusal(a, key, state, state ? where(state) : `"${task.title}"`, close));
    }
  });
}
