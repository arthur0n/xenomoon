/** The refusal text of the two main-session git guards (#239): the shell hook
 * plugin/hooks/block-main-loop-mutations.sh and its web twin in ui/server/core/ui-control.js.
 * Each refusal names exactly ONE next step:
 *   - a named tool, only for what that tool does (commit, push, create a worktree, clean up a
 *     finished one and fast-forward main after a merge (a pull, #273), update from the base);
 *   - the owner card, the pass tool, for a git change no tool makes (rename, tag, remote change,
 *     force push, unmerged branch delete, any other worktree command, `git merge --abort`/`--quit`)
 *     — named only inside a project session, the one place the pass tool exists;
 *   - code work (rebase, cherry-pick, merge of another branch, …): the developer;
 *   - an undo of a staging (`git restore --staged`): the developer, with the one form its guard lets by.
 * The command is read by the one shell reader (shell-read.js); the first refused git call decides.
 * The shell hook loads this file with node; when it cannot, the hook writes its own fixed text. */
import { readShell } from "./shell-read.js";
import { gitReadings } from "./consequential.worktree.js";
import { PUSH_AGENT, PUSH_SKILL } from "./consequential.js";
import { PASS_TOOL } from "./permission-buttons.js";

/** @typedef {"commit" | "push" | "worktree" | "cleanup" | "cleanupOrCard" | "update" | "updateOrDeveloper" | "unstage" | "card" | "developer"} Route */

const LEAD = "Mutating git is refused for the main session (read-only git stays open).";

/** Branches a merge "from the base" names, bare or behind a remote (`origin/main`). */
const BASE_RE = /^(?:[\w.-]+\/)?(?:main|master|develop)$/;
/** `git merge` options that take the next word as their value. */
const MERGE_VALUE_OPTS = new Set(["-m", "-s", "-X", "-F", "--strategy", "--strategy-option", "--file"]); // prettier-ignore
const FORCE_PUSH_RE =
  /^(?:-[A-Za-z]*[fd][A-Za-z]*|--(?:force|force-with-lease|force-if-includes|delete|mirror|prune)(?:=.*)?|\+.*|:.*)$/;
const BRANCH_CARD_RE =
  /^(?:-[A-Za-z]*[DMmCcfu][A-Za-z]*|--(?:move|copy|force|set-upstream-to|unset-upstream)(?:=.*)?)$/;
const BRANCH_DELETE_RE = /^(?:-[A-Za-z]*d[A-Za-z]*|--delete)$/;
/** Code work: the developer's, whatever form. */
const CODE_SUB = new Set(
  "rebase cherry-pick revert am apply reset stash restore switch checkout rm mv clean submodule".split(
    " ",
  ),
);

/** @param {string[]} rest the words after `merge` @returns {Route} */
function mergeRoute(rest) {
  if (rest.includes("--abort") || rest.includes("--quit")) return "card";
  if (rest.includes("--continue")) return "updateOrDeveloper";
  /** @type {string[]} */
  const branches = [];
  for (let i = 0; i < rest.length; i += 1) {
    const w = rest[i] ?? "";
    if (MERGE_VALUE_OPTS.has(w)) i += 1;
    else if (!w.startsWith("-")) branches.push(w);
  }
  return branches.every((b) => BASE_RE.test(b)) ? "update" : "developer";
}

/** @param {string[]} rest the words after `worktree` @returns {Route | null} */
function worktreeRoute(rest) {
  const [verb = "", ...more] = rest;
  if (verb === "list" || verb === "") return null;
  if (verb === "add") return "worktree";
  if (verb === "remove")
    return more.some((w) => /^(?:-[A-Za-z]*f[A-Za-z]*|--force)$/.test(w))
      ? "card"
      : "cleanupOrCard";
  return "card";
}

/** @param {string[]} rest the words after `branch` @returns {Route | null} */
function branchRoute(rest) {
  if (rest.some((w) => BRANCH_CARD_RE.test(w))) return "card";
  return rest.some((w) => BRANCH_DELETE_RE.test(w)) ? "cleanup" : null;
}

/** The subcommands whose route does not depend on their words. A pull after the merge (#273) goes
 * to the cleanup tool, which fast-forwards main (ui/server/cli/issuekit-cleanup.main.js).
 * @type {ReadonlyMap<string, Route>} */
const PLAIN_ROUTES = new Map([
  ["commit", "commit"],
  ["tag", "card"],
  ["pull", "cleanup"],
]);

/** The route of one git call (its words from the subcommand on), or null when it is not refused.
 * @param {string[]} reading @returns {Route | null} */
function readingRoute([sub = "", ...rest]) {
  const plain = PLAIN_ROUTES.get(sub);
  if (plain) return plain;
  if (sub === "push") return rest.some((w) => FORCE_PUSH_RE.test(w)) ? "card" : "push";
  if (sub === "merge") return mergeRoute(rest);
  if (sub === "worktree") return worktreeRoute(rest);
  if (sub === "branch") return branchRoute(rest);
  if (sub === "restore" && rest.some((w) => /^(?:--staged|-[A-Za-z]*S[A-Za-z]*)$/.test(w)))
    return "unstage";
  if (sub === "remote")
    return ["", "show", "get-url", "-v"].includes(rest[0] ?? "") ? null : "card";
  return CODE_SUB.has(sub) ? "developer" : null;
}

/** The route of the first refused git call the command runs; "developer" when none is found (the
 * guard refused on facts this reading does not name). @param {string} cmd @returns {Route} */
export function mainGitRouteOf(cmd) {
  const r = readShell(cmd);
  for (const seg of [...r.segs, ...r.subst])
    for (const reading of gitReadings(seg)) {
      const route = readingRoute(reading);
      if (route) return route;
    }
  return "developer";
}

/** The owner card's step; outside a project session no pass is named. @param {boolean} project */
const cardStep = (project) =>
  project
    ? `No named tool does this. Next step: call the pass tool (\`${PASS_TOOL}\`) once, in this same turn, ` +
      "with the exact command, `searchWords` (2 to 4 words) and `report` {title, whatHappened, " +
      "expected}. No issue is needed: the owner approves it on one card."
    : "No named tool does this. Next step: give the owner the exact command and stop; the owner runs it.";

const UPDATE_STEP =
  "Next step: update from the base with `issuekit branch update <N>` (or `issuekit pr update <PR#> --resolve` when a pull request is open).";
const DEVELOPER_STEP =
  "This is code work. Next step: dispatch the developer agent; it works in its own isolated worktree, so the owner's uncommitted changes are never staged, stashed or parked.";

/** @type {Record<Exclude<Route, "card" | "cleanupOrCard" | "push">, string>} */
const STEPS = {
  commit: "Next step: stage your files with `git add`, then commit with `issuekit commit <N>`.",
  worktree: "Next step: create the worktree with `issuekit worktree <N> --branch <name>`.",
  cleanup:
    "Next step: clean up finished branches and worktrees, and fast-forward main, with `issuekit cleanup --apply`.",
  update: UPDATE_STEP,
  // The update tools finish only a pending merge of the base (issuekit-plumb.resolve.js mergeBase).
  updateOrDeveloper: `${UPDATE_STEP} If that tool refuses because the pending merge is not the base update: ${DEVELOPER_STEP}`, // prettier-ignore
  developer: DEVELOPER_STEP,
  // The one undo of a staging the destructive-git guard lets by (plugin/hooks/block-destructive-git.sh).
  unstage:
    "Next step: dispatch the developer agent to undo the staging with `git restore --staged <files>` alone on one line in that folder, names plain or in single quotes; it passes when every named file's working copy equals its staged copy.",
};

/** The refusal text for a main-session git command the guard refused.
 * @param {string} cmd the command text
 * @param {{ projectSession: boolean }} where inside a project session (the pass tool exists)?
 * @returns {string} */
export function mainGitRoute(cmd, { projectSession }) {
  const route = mainGitRouteOf(cmd);
  /** @type {string} */
  let step;
  if (route === "card") step = cardStep(projectSession);
  else if (route === "cleanupOrCard")
    step = `${STEPS.cleanup} If cleanup keeps that worktree (dirty, locked or not proven merged): ${cardStep(projectSession)}`; // prettier-ignore
  else if (route === "push")
    step = projectSession
      ? "Next step: publish with the publish tool (`mcp__ui__publish`) and the issue."
      : `Next step: dispatch \`${PUSH_AGENT}\` with the \`${PUSH_SKILL}\` skill; it pushes.`;
  else step = STEPS[route];
  return `${LEAD} ${step}`;
}
