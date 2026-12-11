/** One read of a command for every consequential gate (#138): the text is read ONCE by the shell
 * reader (`readShell` in shell-read.js), and every matcher answers from the segments. Imports only
 * the reader and the consequential matchers — never `config.js`, so the PreToolUse
 * hook can load it. */
import { ShellTooDeep, readShell } from "./shell-read.js";
import {
  branchCreateIn,
  depsIn,
  frameworkMergeIn,
  mergeIn,
  pushIn,
  pushRefIn,
  spendIn,
} from "./consequential.js";
import { issueWriteIn } from "./consequential.issue.js";
import { gitReadings, worktreeAddIn } from "./consequential.worktree.js";

/** @typedef {import("./shell-read.js").Seg} Seg */

// State-mutating git, read from ONE segment (#138; moved here from ui-control.js so the web UI's
// role gate and the terminal hook block-main-loop-mutations.sh share one definition):
//   1. subcommands that always mutate;
//   2. `worktree`/`remote`/`submodule` whose mutating VERB is the next word (their list/status
//      forms stay open: `git worktree list` is how the orchestrator checks isolation);
//   3. `git branch`, a READ by default (`-a`, `-v`, `--list`), mutating only behind a
//      delete/move/copy/force/upstream flag.
// `push` is NOT here: it publishes, it does not mutate the tree. The web UI decides it in
// classifyConsequential; the terminal hook adds it itself (`readHookFacts`).
// `add` is NOT here either: the main loop stages its files, then runs `issuekit commit <N>`; the
// gate is a guideline, not a wall (owner, 2026-12-08: "We can allow git add then").
const GIT_MUTATE_SUB = new Set(
  "commit stash rebase merge reset pull cherry-pick revert am apply restore switch checkout rm mv clean tag".split(
    " ",
  ),
);
/** @type {Record<string, Set<string>>} */
const GIT_MUTATE_NESTED = {
  worktree: new Set("add remove move prune repair lock unlock".split(" ")),
  remote: new Set("add remove rm rename set-url set-head set-branches prune".split(" ")),
  submodule: new Set("add update init deinit sync set-url set-branch absorbgitdirs".split(" ")),
};
const GIT_BRANCH_MUTATE_FLAG =
  /^(?:-[A-Za-z]*[DdMmCcf][A-Za-z]*|--(?:delete|move|copy|force|set-upstream-to|unset-upstream)(?:=.*)?)$/;

/** Does this segment run a state-mutating git subcommand (push excluded)? The run words (`rtk`,
 * `env`, …) and git's global options are skipped by `gitReadings` (every reading counts).
 * @param {Seg} seg @returns {boolean} */
export function gitMutates(seg) {
  return gitReadings(seg).some(([sub = "", ...rest]) => {
    if (GIT_MUTATE_SUB.has(sub)) return true;
    const nested = GIT_MUTATE_NESTED[sub];
    if (nested) return nested.has(rest[0] ?? "");
    return sub === "branch" && rest.some((w) => GIT_BRANCH_MUTATE_FLAG.test(w));
  });
}

/** `readShell(cmd)`, refused when the command nests past the reader's depth budget (#128): an
 * unreadable command has no facts, so it THROWS `ShellTooDeep` and every gate's could-not-read
 * path refuses it, never all-false facts that let it pass.
 * @param {string} cmd @returns {import("./shell-read.js").ShellRead} */
function readOrRefuse(cmd) {
  const r = readShell(cmd);
  if (r.unreadable) throw new ShellTooDeep();
  return r;
}

/** The two facts the terminal hooks need (shell-read.mjs), from ONE read of `cmd`: its segments
 * plus the substitutions that run (`sh -c`, `eval`, `$(…)`, backticks). `commit`: a segment runs
 * `git [global options] commit`. `gitMutate`: a segment mutates the repo or pushes. Throws
 * `ShellTooDeep` past the depth budget (`readOrRefuse`).
 * @param {string} cmd @returns {{ commit: boolean, gitMutate: boolean }} */
export function readHookFacts(cmd) {
  const r = readOrRefuse(cmd);
  const running = [...r.segs, ...r.subst];
  const runs = (/** @type {Seg} */ seg, /** @type {string} */ sub) =>
    gitReadings(seg).some((a) => a[0] === sub);
  return {
    commit: running.some((seg) => runs(seg, "commit")),
    gitMutate: running.some((seg) => gitMutates(seg) || runs(seg, "push")),
  };
}

/** What the matchers need beyond the command: the session's folder and the framework checkout
 * (absolute; "" when unknown), the framework's `owner/name` (null when unknown), the
 * project's declared spend patterns, and whether a folder is a checkout of the session's project
 * (the cd push shape, #158; without it that shape names no target).
 * @typedef {{ cwd?: string, frameworkDir?: string, frameworkRepo?: string | null, spendPatterns?: string[], inProject?: (dir: string) => boolean }} ReadContext */

/** The text of the cd push shape (#158): bare characters around exactly one `&&`. */
const AND_CHAIN_RE = /^[\sA-Za-z0-9._/~-]*&&[\sA-Za-z0-9._/~-]*$/;

/** The routine push's parts (`pushRefIn`) of `cmd`, read as `r`: the one-segment shape, or
 * `cd <dir> && <push>` when `inProject(dir)`. The one parse behind `pushTarget` and the How-far
 * check at the push (issuekit-push.js `pushContractStops`), so both name the same push.
 * @param {string} cmd @param {import("./shell-read.js").ShellRead} r
 * @param {(dir: string) => boolean} [inProject] */
export function pushRefOf(cmd, r, inProject = () => false) {
  return pushRefIn(r.segs, r.bare, { chain: AND_CHAIN_RE.test(cmd), inProject });
}

/** Every fact a gate decides from.
 * @typedef {object} CommandFacts
 * @property {boolean} push a segment runs `git push`
 * @property {string | null} pushTarget the branch of the routine push shape (`pushRefOf`), or null (gates)
 * @property {boolean} merge a segment merges a PR or promotes
 * @property {boolean} frameworkMerge a merge of a framework PR by any door other than `issuekit pr merge`
 * @property {boolean} deps a segment changes dependencies
 * @property {boolean} spend a runner segment (or a script fed to one) calls a metered endpoint
 * @property {boolean} branchCreate a segment creates a git branch
 * @property {string | null} rawIssueWrite the raw issue write matched (e.g. `gh issue comment`)
 * @property {boolean} worktreeAdd a segment makes a git worktree by hand */

/** Read `cmd` once and answer every consequential check from its segments and the substitutions
 * that run (`$(…)` and backticks in double quotes or heredocs, at any nesting): a command the
 * shell executes is a command wherever it is written. `pushTarget` reads the segments alone (its
 * shape is one bare segment, or `cd <project checkout> && <it>`: `pushRefOf`). Throws `ShellTooDeep` past the depth budget (`readOrRefuse`).
 * @param {string} cmd the Bash command text @param {ReadContext} [ctx] @returns {CommandFacts} */
export function readCommand(cmd, ctx = {}) {
  const r = readOrRefuse(cmd);
  const running = [...r.segs, ...r.subst];
  return {
    push: pushIn(running),
    pushTarget: pushRefOf(cmd, r, ctx.inProject)?.branch ?? null,
    merge: mergeIn(running),
    frameworkMerge: frameworkMergeIn(
      r.segs,
      ctx.cwd ?? "",
      ctx.frameworkDir ?? "",
      ctx.frameworkRepo ?? null,
      r,
    ),
    deps: depsIn(running),
    spend: spendIn(running, r.scripts, ctx.spendPatterns ?? []),
    branchCreate: branchCreateIn(running),
    rawIssueWrite: issueWriteIn(running),
    worktreeAdd: worktreeAddIn(running),
  };
}
