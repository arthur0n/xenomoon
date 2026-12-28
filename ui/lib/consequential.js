/** What counts as a CONSEQUENTIAL command — one definition, for every layer that gates one.
 *
 * These matchers are enforced twice over, and the two enforcers cannot be allowed to disagree:
 *
 *   - the permission layer (`ui-control.js` → `consequentialActionGate`), which sees only the
 *     sessions the framework's own server spawns; and
 *   - the PreToolUse hook (`plugin/hooks/consequential-gate.mjs`), which is the ONLY thing standing
 *     between a sub-agent — or any terminal session — and the same command, because the role gate
 *     beside it deliberately exits for sub-agents.
 *
 * A second definition is a second answer to "is this a push", and the layer that says no is the one
 * that ships. This is the `commit-parse.sh` doctrine — two hooks, one parser — in JS.
 *
 * NO CONFIG IMPORTS, deliberately. A hook must be able to load this without pulling in `config.js`,
 * whose import triggers a load-time domain/engine probe (the same reason `skill-registry.js`
 * refuses it). Its only imports are the shell reader `shell-read.js` and its own dotted siblings
 * (`consequential.worktree.js` for `gitReadings`, and the re-exported `consequential.issue.js` /
 * `consequential.worktree.js`, moved out for the line cap), which import only the reader.
 *
 * Every matcher takes the reader's segments (`Seg[]`, #138): only the reader sees the text, so a
 * quoted `; git push` is an argument, never a command. No export here takes the command text:
 * `consequential.read.js` → `readCommand` reads a command once into every fact, and
 * `framework-remote.js` → `commandFactsAt` adds the framework checkout to that read.
 */
import { readShell, scopeOf, stripRunWords } from "./shell-read.js";
import { gitReadings } from "./consequential.worktree.js";
import { branchWordsCreate } from "./consequential.branch.js";

/** @typedef {import("./shell-read.js").Seg} Seg */

// ── push ─────────────────────────────────────────────────────────────────────
/** Does any segment run `git push` (behind `rtk` and the other run words, past git's global
 * options such as `-C <path>`)? @param {Seg[]} segs @returns {boolean} */
export function pushIn(segs) {
  return segs.some((seg) => gitReadings(seg).some((a) => a[0] === "push"));
}

// ── the push lane ────────────────────────────────────────────────────────────
/** The one sub-agent the push checks let type a push (`pushDecision`): by the rule it pushes only
 * in a plain terminal session; in a project session the main session publishes with the publish
 * tool (mcp__ui__publish). Named here, once, so the permission layer and the hook cannot disagree. */
export const PUSH_AGENT = "senior-analyst";
/** The skill that terminal push runs: verify the gates, then push. */
export const PUSH_SKILL = "push-method";

/** A dispatch may name an agent in this plugin's namespace (`xenomoon:senior-analyst`) or bare.
 * Compare on the bare name: an exact-string match reads the sanctioned lane as "some other
 * sub-agent" on the installs that namespace it. Only our own prefix is stripped, so another
 * plugin's `other:senior-analyst` stays a different agent. @param {string} agent */
export const bareAgent = (agent) =>
  agent.startsWith("xenomoon:") ? agent.slice("xenomoon:".length) : agent;

export const OTHER_AGENT_PUSH_DENY =
  "A push is never made by the lane that authored the work. Report ready-to-push instead: the " +
  "branch, the commits, and what a push would publish. In a project session the main session " +
  "publishes from that report with the publish tool (mcp__ui__publish); in a plain terminal " +
  "session the `senior-analyst` with `push-method` pushes.";

/** Every push prompt ends with this: an approval on the task board never reaches the tool-call
 * check, so the prompt says where approval has to happen (owner decision, #103). */
export const BOARD_APPROVAL_NOTE =
  "A board approval does not reach this check: approve in this prompt, or stop.";

export const PUSH_LANE_ASK =
  "This push REACHES THE DEPLOY BRANCH (or its target cannot be named), so it ships — the " +
  "pipeline's last gate, and this is the `senior-analyst` (`push-method`) asking for it. In a " +
  "project session publishing is the main session's publish tool (mcp__ui__publish), not a " +
  "typed push; the senior-analyst pushes only in a plain terminal session. Approve once " +
  "the branch is fast-forward on the intended remote, the commit gate's verdicts are green and " +
  "unblocked, and the checks are not red. A routine work-branch push under this project's branch " +
  "model does not ask — but ONLY in the bare shape `git push <remote> <branch>`, alone or as " +
  "`cd <absolute path of a checkout of this project> && git push <remote> <branch>`: any other " +
  "chain (`; echo …` exit-capture included), redirect or extra flag gates as unnameable. " +
  BOARD_APPROVAL_NOTE;

export const UNKNOWN_AGENT_PUSH_ASK =
  "`git push` toward the deploy branch (or an unnamed target). This surface cannot tell WHICH " +
  "agent is asking, so the question comes to you. In a project session the main session " +
  "publishes with the publish tool (mcp__ui__publish) and a sub-agent reports ready-to-push " +
  "instead of pushing; in a plain terminal session the push is the `senior-analyst`'s, running " +
  "`push-method` — adversarial to the author — and every other lane reports ready-to-push. " +
  "Approve only if that terminal push is what is running. (A routine work-branch " +
  "push does not ask — but only in the bare shape `git push <remote> <branch>`, alone or after " +
  "`cd <absolute path of a checkout of this project> &&`; other chains, redirects and extra " +
  "flags gate as unnameable.) " +
  BOARD_APPROVAL_NOTE;

export const TOP_LEVEL_PUSH_ASK =
  "`git push` toward the deploy branch (or an unnamed target) — the pipeline's last gate. In a " +
  "project session the main session publishes with the publish tool (mcp__ui__publish), not a " +
  "typed push; in a plain terminal session the push is `senior-analyst` + `push-method`, and " +
  "this prompt IS its gate. Approve only if publishing this is the agreed next step. " +
  BOARD_APPROVAL_NOTE;

export const HOW_FAR_PUSH_DENY =
  "This push is past the issue's \"How far\" line (the owner's contract, #151). Nothing is " +
  "published; report ready and stop — the owner moves the line, not the lane:";

export const SECURITY_PUSH_DENY =
  "This push carries code whose exact commit has no finished security review, or one with an " +
  "open high finding (#255). Nothing is published; run what the line below names, then push again:";

export const HOW_FAR_UNREADABLE_ASK =
  "The issue's \"How far\" line (the owner's contract, #151) could not be read for this push, so " +
  "it is not allowed on its own. Approve only if publishing this is the agreed next step. " +
  BOARD_APPROVAL_NOTE +
  "\nNot read:";

/** @typedef {{ verdict: "allow" | "ask" | "deny", message: string }} LaneDecision */

/**
 * Who may push, and how. Role first, then the branch model's line between routine and consequential:
 *
 *   - the orchestrator NEVER types a push, whatever the policy says (in a project session it
 *     publishes with the publish tool, mcp__ui__publish); the deny carries no text, the caller
 *     writes it with mainGitRoute(cmd) — a routing rule, which is what lets
 *     `push` live here instead of in the mutating-git role regexes (push publishes; it does not
 *     mutate the tree);
 *   - only the push lane (PUSH_AGENT with PUSH_SKILL, the plain terminal session's pusher) types a
 *     push, and it is a DIFFERENT agent from the one that authored the work — adversarial by
 *     design: verify, push when clean, FLAG problems, never fix;
 *   - a push that does NOT reach the deploy branch is the pipeline's routine work (a work branch
 *     pushed for a pull request into `main`, or into `develop` under the develop way) and is allowed for the lane;
 *   - a push that reaches the deploy branch — or whose target cannot be named — is the
 *     consequential half, governed by `policy.push` (`ask` default, `allow` per-project opt-in).
 *
 * @param {string | null} agent exact identity ("main" or an agent name), or null where the surface
 *   cannot name it (the PreToolUse hook sees only whether an `agent_id` is present)
 * @param {boolean} isSubagent did a sub-agent raise this call at all
 * @param {"ask" | "allow"} policy the project's `.xenomoon/settings.json` → policy.push
 * @param {boolean | null} deployReaching does this push land on a deploy branch — null when the
 *   target could not be determined (bare `git push`, unknown refspec), which gates like true
 * @param {string[]} [contractStops] the How-far STOPs of the issues the pushed commits cite
 *   (ui/server/cli/issuekit-push.js `pushContractStops`, #151): any one refuses the push on every
 *   surface and under every policy — the owner's contract, not a role question
 * @param {string[]} [unreadable] what `pushContractStops` could not read (a push that is not the
 *   routine shape, an unreadable issue or line, a failed read): a push allowed today ASKS instead,
 *   because a contract that cannot be read is never an allow (#151 T1); one that asks keeps its ask
 * @param {string[]} [securityStops] the security review's stop of the pushed commit (#255,
 *   `pushContractStops` → `security`): it refuses the push on every surface, under its own heading
 * @returns {LaneDecision} */
export function pushDecision(
  agent,
  isSubagent,
  policy,
  deployReaching,
  contractStops = [],
  unreadable = [],
  securityStops = [],
) {
  // The main session's refusal text is mainGitRoute's (ui/lib/main-git-route.js, #239): it needs
  // the command (a force push goes to the owner card), so the caller writes it.
  if (agent === "main") return { verdict: "deny", message: "" };
  if (agent !== null && bareAgent(agent) !== PUSH_AGENT)
    return { verdict: "deny", message: OTHER_AGENT_PUSH_DENY };
  const denied = [
    ...(contractStops.length ? [HOW_FAR_PUSH_DENY, ...contractStops] : []),
    ...(securityStops.length ? [SECURITY_PUSH_DENY, ...securityStops] : []),
  ];
  if (denied.length) return { verdict: "deny", message: denied.join("\n") };
  if (deployReaching === false || policy === "allow")
    return unreadable.length
      ? { verdict: "ask", message: `${HOW_FAR_UNREADABLE_ASK}\n${unreadable.join("\n")}` }
      : { verdict: "allow", message: "" };
  if (agent !== null) return { verdict: "ask", message: PUSH_LANE_ASK };
  return { verdict: "ask", message: isSubagent ? UNKNOWN_AGENT_PUSH_ASK : TOP_LEVEL_PUSH_ASK };
}

/**
 * THREAT BOUNDARY, stated once for every matcher in this file: these gates are guardrails against
 * agent DRIFT — an agent typing the honest command gets the honest rule. They are not a sandbox
 * against deliberate evasion (`sh -c`, `env` prefixes, aliases, xargs): every hook in this
 * framework is fail-open matching by the same deliberate stance, and a session determined to evade
 * its own guardrails is a trust failure no matcher fixes.
 *
 * The branch a push lands on — but ONLY when the command is the one ROUTINE shape, fail-closed:
 *
 *   [rtk] git [-C <dir>] push [-u|--set-upstream] <remote> <branch>
 *
 * Single bare remote, single bare branch, nothing else. Any other form — bare `git push`, a colon
 * refspec, `--delete`, `--mirror`, `--all`, `--tags`, `--force*`, `--repo`, `-o`, quoted refs,
 * chains around it — returns null, and null GATES. A publish gate must never guess what git would
 * do with flag arity; the narrow shape is the one whose meaning is beyond argument, and the push
 * lane's skill is told to use exactly it. Read on segments: the command must be ONE segment, and
 * `bare` (`readShell`) says its text holds no quote, escape, expansion, operator or comment.
 * (`pushRefIn` also reads `cd <dir> && <that push>`, given the facts only a caller with the
 * command text and git has: `consequential.read.js` → `pushRefOf`, #158.)
 * @param {Seg[]} segs @param {boolean} bare @returns {string | null} the branch, or null */
export function pushTargetIn(segs, bare) {
  return pushRefIn(segs, bare)?.branch ?? null;
}

/** The second routine shape (#158), the push lane's own: `cd <dir> && <the push above, no -C>`,
 * exactly two segments joined by `&&` (`chain`: the text is bare but for that one `&&`,
 * `consequential.read.js` → `pushRefOf`), the first exactly `cd <one absolute path>`, and that
 * folder a checkout of the session's project (`inProject`, framework-remote.js → `checkoutOf`).
 * @typedef {{ chain: boolean, inProject: (dir: string) => boolean }} CdPush */

/** The routine shape's parts (`pushTargetIn`'s one parse): the `-C` or `cd` folder (null when
 * none), the remote and the branch; null for every other form. Read by the How-far check at the
 * push (#151). @param {Seg[]} segs @param {boolean} bare @param {CdPush} [cd] the cd shape's
 * facts; without them that shape is null
 * @returns {{ dir: string | null, remote: string, branch: string } | null} */
export function pushRefIn(segs, bare, cd) {
  const [w, push] = segs;
  if (bare && segs.length === 1 && w) return pushParts(w);
  if (!cd?.chain || segs.length !== 2 || !push || push.includes("-C")) return null;
  const dir = absCd(w);
  const ref = dir ? pushParts(push) : null;
  return ref && dir && cd.inProject(dir) ? { ...ref, dir } : null;
}

/** The folder of a segment that is exactly `cd <plain normalised absolute path>`, else null: no
 * `.` or `..` segment and no empty one (trailing or doubled slash), because `git -C` resolves a
 * symlink before `..` and the shell's `cd` does not, so the two could name different folders.
 * @param {Seg | undefined} w @returns {string | null} */
function absCd(w) {
  const dir = w?.[0] === "cd" && w.length === 2 ? (w[1] ?? "") : "";
  const parts = dir.split("/").slice(1);
  const plain = dir.startsWith("/") && parts.every((s) => s !== "" && s !== "." && s !== "..");
  return plain ? dir : null;
}

/** One push segment's parts, or null when it is not the routine shape.
 * @param {Seg} w @returns {{ dir: string | null, remote: string, branch: string } | null} */
function pushParts(w) {
  const args = routinePushArgs(w);
  if (!args) return null;
  const [remote = "", branch = "", ...extra] = args;
  if (extra.length || !/^[A-Za-z0-9._][A-Za-z0-9._-]*$/.test(remote)) return null;
  if (!/^[A-Za-z0-9._/][A-Za-z0-9._/-]*$/.test(branch) || branch === "HEAD") return null;
  // A qualified ref (`refs/heads/main`) would be compared literally with the deploy branch's name.
  if (branch.startsWith("refs/")) return null;
  const git = w.indexOf("git");
  return { dir: w[git + 1] === "-C" ? (w[git + 2] ?? null) : null, remote, branch };
}

/** The words after `[rtk] git [-C <dir>] push [-u|--set-upstream]`, or null when the segment
 * does not start that way. @param {Seg} w @returns {string[] | null} */
function routinePushArgs(w) {
  let i = w[0] === "rtk" ? 1 : 0;
  if (w[i] !== "git") return null;
  i += w[i + 1] === "-C" && w[i + 2] !== undefined ? 3 : 1;
  if (w[i] !== "push") return null;
  return w.slice(w[i + 1] === "-u" || w[i + 1] === "--set-upstream" ? i + 2 : i + 1);
}

// ── merge / promote ──────────────────────────────────────────────────────────
/** PR-merge and promote commands — `gh pr merge` and `issuekit pr merge|promote`. Plain
 * `git merge` is NOT this: that is tree work inside a branch, and the mutating-git role rules own it. Matches issuekit whether invoked bare or by its
 * shipped path (`node …/issuekit.js`). @param {string[]} w a segment's words, run words stripped */
function mergeWords(w) {
  if (w[0] === "gh") return ghArgs(w).path.slice(0, 2).join(" ") === "pr merge";
  const i = issuekitVerbAt(w);
  return i > 0 && ((w[i] === "pr" && w[i + 1] === "merge") || w[i] === "promote");
}
/** Where issuekit's verb stands in a segment's words (bare `issuekit` 1, `node …/issuekit.js` 2),
 * 0 when the segment is no issuekit call. @param {string[]} w */
const issuekitVerbAt = (w) =>
  w[0] === "issuekit" ? 1 : w[0] === "node" && /issuekit\.js$/.test(w[1] ?? "") ? 2 : 0;
/** A PR merge (`gh pr merge`, `issuekit pr merge`): the merge words but `issuekit promote`.
 * @param {string[]} w */
const prMergeWords = (w) => mergeWords(w) && w[issuekitVerbAt(w) || -1] !== "promote";
/** gh's short flags that take a value (`-R` repo; `pr merge` -b -F -t -A; `api` -X -H -f -F -q -t
 * -p) and its long ones. */
const GH_SHORT_VALUE = new Set(["R", "b", "F", "t", "A", "X", "H", "f", "q", "p"]);
const GH_LONG_VALUE = new Set(
  ["repo", "body", "body-file", "subject", "author-email", "match-head-commit", "method", "header"]
    .concat(["raw-field", "field", "input", "jq", "template", "hostname", "cache", "preview"])
    .map((n) => `--${n}`),
);
/** A gh (or issuekit) segment's words read as cobra/pflag read them, probed on gh 2.82.1 (#99):
 * a flag may stand anywhere, also before the subcommand (`gh -R o/n pr view 1`, `gh pr -R o/n view
 * 1`); the repo flag is `-R o/n`, `-Ro/n`, `-R=o/n`, `--repo o/n`, `--repo=o/n`, or the last
 * flag of a short cluster (`-sRo/n`, `-sR o/n`); a long flag is never abbreviated. `path`: the
 * words that are no flag and no flag's value (subcommands, then arguments). `repos`: every repo
 * flag's value ("" when none follows). @param {string[]} w the words, the program first
 * @returns {{ path: string[], repos: string[] }} */
function ghArgs(w) {
  /** @type {string[]} */ const path = [];
  /** @type {string[]} */ const repos = [];
  for (let i = 1; i < w.length; i++) {
    const a = w[i] ?? "";
    if (a === "--") {
      path.push(...w.slice(i + 1));
      break;
    }
    const long = /^(--[^=]+)(=)?([\s\S]*)$/.exec(a);
    const short = long ? null : /^-([^-][\s\S]*)$/.exec(a);
    if (!long && !short) path.push(a);
    const got = long ? longFlag(long) : shortFlag(short?.[1] ?? "");
    if (!got) continue;
    const value = got.value ?? w[++i] ?? "";
    if (got.flag === "-R" || got.flag === "--repo") repos.push(value);
  }
  return { path, repos };
}
/** A long flag that takes a value, with its `=` value if written. @param {RegExpExecArray} m */
function longFlag(m) {
  const flag = m[1] ?? "";
  return GH_LONG_VALUE.has(flag) ? { flag, value: m[2] ? (m[3] ?? "") : undefined } : null;
}
/** The first flag of a short cluster that takes a value; the rest of the cluster (one leading
 * `=` dropped) is its value, else the next word is. @param {string} cluster */
function shortFlag(cluster) {
  const k = [...cluster].findIndex((c) => GH_SHORT_VALUE.has(c));
  if (k === -1) return null;
  const rest = cluster.slice(k + 1);
  return { flag: `-${cluster[k] ?? ""}`, value: rest === "" ? undefined : rest.replace(/^=/, "") };
}
/** `GH_REPO` as the gh process of one segment sees it (#99 round 2); gh targets it when no `-R`
 * is given (`gh api --help`; probed on gh 2.82.1 with read-only `gh pr view 1 --json url`, both
 * `GH_REPO=o/n gh …` and `env GH_REPO=o/n gh …` aim at o/n). Three cases: (1) an assignment
 * prefix of that gh command itself (`GH_REPO=o/n gh …`, `env GH_REPO=o/n gh …`, also after
 * `rtk proxy`) names the repo; (2) a `GH_REPO` set anywhere else in the text (an assignment or a
 * prefix of another segment, `export`/`declare`/`typeset`/`readonly`/`local GH_REPO…`, inside a
 * subshell, a `-c` string or `eval`) cannot be resolved by reading: it adds an unresolved name
 * (""), which fails closed as a framework merge by another door; (3) a `GH_REPO=x` that is an
 * ordinary argument of another command (`echo GH_REPO=x`) sets nothing and is ignored, so the
 * folder decides. @param {Seg} seg @param {Seg[]} setters every segment that sets GH_REPO
 * @returns {string[]} */
function ghEnvFor(seg, setters) {
  const own = setters.includes(seg) ? runPrefix(seg).filter((x) => x.startsWith("GH_REPO=")) : [];
  const elsewhere = setters.some((x) => x !== seg);
  return [...own.map((x) => x.slice(8)), ...(elsewhere ? [""] : [])];
}
/** The run words before a segment's real executable (`stripRunWords`). @param {Seg} seg */
const runPrefix = (seg) => seg.slice(0, seg.length - stripRunWords(seg).length);
const EXPORTERS = new Set(["export", "declare", "typeset", "readonly", "local"]);
/** @param {Seg} seg */
const exportsGhRepo = (seg) => {
  const w = stripRunWords(seg);
  return EXPORTERS.has(w[0] ?? "") && w.slice(1).some((x) => /^GH_REPO(=|$)/.test(x));
};
/** Does a segment set GH_REPO (case 1 or 2 of `ghEnvFor`)? @param {Seg} seg */
const setsGhRepo = (seg) =>
  runPrefix(seg).some((x) => x.startsWith("GH_REPO=")) || exportsGhRepo(seg);

/** Does any segment merge a PR or promote? @param {Seg[]} segs @returns {boolean} */
export function mergeIn(segs) {
  return segs.some((seg) => mergeWords(stripRunWords(seg)));
}

export const SUBAGENT_MERGE_DENY =
  "Merging and promoting are the orchestrator's plumbing, never a worker's. Report merge-ready — " +
  "the PR number and its checks state — and stop there.";

export const MERGE_ASK =
  "Merge / promote is consequential and irreversible. Approve only if this merge is the agreed " +
  "next step and its checks are green (`issuekit pr merge <PR#> --when-green` refuses on a red " +
  "run instead of merging blind).";

/** A project PR merge typed by hand in a project-server session (#159): the server layer and the
 * hook (marker `XENOMOON_PROJECT_SESSION`) both refuse it with this text. */
export const HAND_MERGE_DENY =
  "A merge is not typed by hand in a project session. Call the publish tool (mcp__ui__publish) " +
  "with the issue: it runs the review, the CI wait and the merge in order. Nothing was run.";

/**
 * Who may merge a PR / promote, and how. Sub-agents never do (they report merge-ready); the main
 * loop is governed by `policy.merge` — `ask` puts a human on it, `allow` is the per-project opt-in
 * that lets an autonomous pipeline merge when its goal orders it.
 * @param {string | null} agent @param {boolean} isSubagent @param {"ask" | "allow"} policy
 * @returns {LaneDecision} */
export function mergeDecision(agent, isSubagent, policy) {
  if (isSubagent) return { verdict: "deny", message: SUBAGENT_MERGE_DENY };
  if (policy === "allow") return { verdict: "allow", message: "" };
  return { verdict: "ask", message: MERGE_ASK };
}

// ── merge on the framework repo ──────────────────────────────────────────────
export const FRAMEWORK_MERGE_DENY =
  "framework PRs are merged only through `issuekit pr merge <PR#>` (issues #99, #105): it checks " +
  "the cited issue's How far and the Codex review of the head commit, and merges that commit only";

/** The supported merge door: `issuekit pr merge` (bare or `node …/issuekit.js`). It runs
 * decideMerge and pins the reviewed commit itself (issuekit-plumb.js `checkPrMerge`), so a gate
 * judges it as any other PR merge. @param {string[]} w a segment's words, run words stripped */
function supportedMergeDoor(w) {
  const i = issuekitVerbAt(w);
  return i > 0 && w[i] === "pr" && w[i + 1] === "merge";
}
/** A merge or promote by any door but `issuekit pr merge`. @param {string[]} w */
const otherMergeDoor = (w) => mergeWords(w) && !supportedMergeDoor(w);

/** `gh api …repos/<owner>/<name>/merges` or `…/pulls/<n>/merge`, captured owner and name. */
const GH_API_MERGE_RE =
  /(?:^|[\s"'/])repos\/([^/\s"']+)\/([^/\s"']+)\/(?:merges|pulls\/\d+\/merge)\b/;
const GRAPHQL_MERGE_RE = /\b(?:mergePullRequest|enablePullRequestAutoMerge)\b/i;
/** A PR named by URL (`https://github.com/<owner>/<name>/pull/<n>`), captured owner and name. */
const PR_URL_RE = /(?:^|[\s"'])https?:\/\/[^/\s"']+\/([^/\s"']+)\/([^/\s"']+)\/pull\/\d+/g;
/** EVERY PR URL's `owner/name` in `text`: one never hides another. @param {string} text */
const prUrlRepos = (text) => [...text.matchAll(PR_URL_RE)].map((m) => `${m[1] ?? ""}/${m[2] ?? ""}`); // prettier-ignore

/** The folder a `cd` segment's words name, or null when the words alone cannot tell it: a leading
 * `~` or `-`, a `$` expansion (`literalDollars` false), an empty word, no word (`cd`, `cd $(pwd)`:
 * the reader split the substitution off) or more than one word.
 * @param {string[]} args @param {boolean} literalDollars */
function cdTarget(args, literalDollars) {
  const to = args[0] ?? "";
  if (args.length !== 1 || to === "" || /^[~-]/.test(to)) return null;
  return to.includes("$") && !literalDollars ? null : to;
}

/** `dir` made absolute against `base` with `.`/`..` folded, by string alone (no imports here).
 * @param {string} base @param {string} dir @returns {string} */
function resolveDir(base, dir) {
  /** @type {string[]} */
  const out = [];
  for (const part of (dir.startsWith("/") ? dir : `${base}/${dir}`).split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return `/${out.join("/")}`;
}

/** @param {string} dir @param {string} root @returns {boolean} */
function insideDir(dir, root) {
  const r = resolveDir("/", root);
  return dir === r || dir.startsWith(r === "/" ? "/" : `${r}/`);
}

/** `owner/name` lower-cased from `owner/name`, `host/owner/name`, a URL or an scp-style
 * `user@host:owner/name`, with or without `.git`. @param {string} s @returns {string | null} */
export function normRepo(s) {
  const parts = s
    .replace(/^[^@/:\s]+@[^:/\s]+:/, "")
    .replace(/\.git\/?$/i, "")
    .split("/")
    .filter(Boolean);
  return parts.length >= 2 ? parts.slice(-2).join("/").toLowerCase() : null;
}

/** The repos one gh segment names (#299): every `-R`/`--repo` value in any form gh reads
 * (`ghArgs`), its `GH_REPO` (`ghEnvFor`: one set elsewhere in the command cannot be read) and a PR
 * URL, each through `normRepo`; null for a name that cannot be read (an expansion, no
 * `owner/name`). `path`: the words that are no flag and no flag's value.
 * @param {Seg} seg the segment, run words included @param {Seg[]} segs every segment of the command
 * @returns {{ path: string[], named: (string | null)[] }} */
export function ghNamedRepos(seg, segs) {
  const w = stripRunWords(seg);
  const gh = ghArgs(w);
  const env = ghEnvFor(seg, segs.filter(setsGhRepo));
  const named = [...gh.repos, ...env, ...prUrlRepos(w.join(" "))];
  return { path: gh.path, named: named.map((r) => (/[$`]/.test(r) ? null : normRepo(r))) };
}

/** A `gh api graphql` merge (`mergePullRequest`,`enablePullRequestAutoMerge`) is the framework's
 * when it runs inside the framework folder or its words name the framework's `owner/name`. The
 * mutation takes a PR node id, which does not name the repo: outside those two cases it counts as
 * a project merge (`segmentMergesProject`), refused in a project session.
 * @param {string} text this segment's words and those of the segments after it
 * @param {boolean} inFolder @param {string | null} fwRepo @returns {boolean} */
function graphqlMergesFramework(text, inFolder, fwRepo) {
  if (!GRAPHQL_MERGE_RE.test(text)) return false;
  return inFolder || (fwRepo !== null && text.toLowerCase().includes(fwRepo));
}

/** Does this one segment merge on the framework repo? An explicit repo (`-R`/`--repo` in any form
 * gh reads, `GH_REPO`, a PR URL, or the `gh api` URL; read from the words by `ghArgs`) decides
 * alone; without one the folder the segment runs in decides.
 * @param {string[]} w the segment's words, run words stripped @param {string} rest the words of
 * this segment and those after it @param {boolean} inFolder @param {string | null} fwRepo
 * @param {{ repos: string[], literalDollars: boolean }} env the command's `GH_REPO` values and
 *   whether its `$` are literal @param {(w: string[]) => boolean} [door] the merge words judged
 *   (default: every door but `issuekit pr merge`) @returns {boolean} */
function segmentMergesFramework(w, rest, inFolder, fwRepo, env, door = otherMergeDoor) {
  const seg = w.join(" ");
  const gh = ghArgs(w);
  const ghEnv = w[0] === "gh" ? env.repos : [];
  if (w[0] === "gh" && gh.path[0] === "api") {
    if (gh.path[1] === "graphql") return graphqlMergesFramework(rest, inFolder, fwRepo);
    const api = GH_API_MERGE_RE.exec(gh.path.slice(1).join(" "));
    if (!api) return false;
    // `{owner}/{repo}` is filled in by gh from GH_REPO, else from the folder's own repo.
    if (api[1] === "{owner}" && api[2] === "{repo}")
      return ghEnv.length ? namesFramework(ghEnv, fwRepo, env.literalDollars) : inFolder;
    return namesFramework([`${api[1]}/${api[2]}`], fwRepo, env.literalDollars);
  }
  // The gate judges the door; the door (`issuekit pr merge`) judges the merge with decideMerge.
  if (!door(w)) return false;
  const named = [...gh.repos, ...ghEnv, ...prUrlRepos(seg)];
  return named.length ? namesFramework(named, fwRepo, env.literalDollars) : inFolder;
}

/** Do the repos a merge names include the framework's? A name the words cannot resolve (empty, a
 * `$` or backtick expansion, no `owner/name`) fails closed: it counts as the framework (#99).
 * With no known framework repo only an unresolved name counts.
 * @param {string[]} named @param {string | null} fwRepo @param {boolean} literalDollars */
function namesFramework(named, fwRepo, literalDollars) {
  return named.some((r) => {
    const repo = !literalDollars && /[$`]/.test(r) ? null : normRepo(r);
    return repo === null || (fwRepo !== null && repo === fwRepo);
  });
}

/**
 * Does this command merge a PR, or promote, on the FRAMEWORK repo by a door other than
 * `issuekit pr merge` (`supportedMergeDoor`, which is judged as a plain merge)? Per segment:
 * the target is the framework when an explicit `-R`/`--repo` or a `gh api` URL names
 * `frameworkRepo`, or, with no explicit repo, when the segment's folder is inside `frameworkDir`.
 * That folder starts at `cwd` and follows `cd <dir>` segments of the same shell: a child shell
 * (`( … )`, `$( … )`, backticks, `sh -c`, `scopeOf`) starts in its parent's folder, and its `cd`
 * never moves the parent's. `text.subst` (the substitutions read apart from their place) runs in
 * every folder the command's own shell passes through. A `git -C <dir>` changes the folder
 * of its own git segment only, never a later one (`gh` has no `-C`). The run words (`command`,
 * `env`, `VAR=x`, `time`, `nohup`, `rtk [proxy]`, …) are stripped first (`stripRunWords`).
 * `frameworkRepo` is null when `frameworkRemote` gave `{ error }`: the repo-name test is then
 * skipped and the folder test alone decides.
 * @param {Seg[]} segs the reader's segments
 * @param {string} cwd the session's folder (absolute; "" when unknown)
 * @param {string} frameworkDir the framework checkout (absolute; "" when unknown)
 * @param {string | null} frameworkRepo the framework's `owner/name`, or null
 * @param {{ comments?: string[], literalDollars?: boolean, subst?: Seg[] }} [text] from `readShell`: the `#`
 *   comments (a GraphQL merge counts when one names the framework's `owner/name`) and whether a
 *   `$` left in a `cd` word is literal (default false: the folder is then unknown)
 * @returns {boolean}
 */
export function frameworkMergeIn(segs, cwd, frameworkDir, frameworkRepo, text = {}) {
  return mergeWalk(segs, cwd, frameworkDir, frameworkRepo, text, segmentMergesFramework);
}

/**
 * Does this command merge a pull request that is NOT the framework's (#159): `gh pr merge`,
 * `issuekit pr merge` (any door) or a `gh api` merge URL, whose target `frameworkMergeIn`'s
 * rules do not place on the framework? `issuekit promote` is not counted. A target the words
 * cannot resolve counts as the framework there, so it is not counted here; a `gh api graphql`
 * merge (`mergePullRequest`, `enablePullRequestAutoMerge`) names a node id, not a repo, so one
 * that `graphqlMergesFramework` does not place on the framework counts here (fails closed).
 * Same arguments as `frameworkMergeIn`. @param {Seg[]} segs @param {string} cwd
 * @param {string} frameworkDir @param {string | null} frameworkRepo
 * @param {{ comments?: string[], literalDollars?: boolean, subst?: Seg[] }} [text] @returns {boolean}
 */
export function projectPrMergeIn(segs, cwd, frameworkDir, frameworkRepo, text = {}) {
  return mergeWalk(segs, cwd, frameworkDir, frameworkRepo, text, segmentMergesProject);
}

/** One segment merges a PR that is not the framework's. Arguments as `segmentMergesFramework`.
 * @type {SegmentHit} */
function segmentMergesProject(w, rest, inFolder, fwRepo, env) {
  const gh = ghArgs(w);
  const api = w[0] === "gh" && gh.path[0] === "api";
  if (api && gh.path[1] === "graphql")
    return GRAPHQL_MERGE_RE.test(rest) && !graphqlMergesFramework(rest, inFolder, fwRepo);
  if (api ? !GH_API_MERGE_RE.test(gh.path.slice(1).join(" ")) : !prMergeWords(w)) return false;
  return !segmentMergesFramework(w, rest, inFolder, fwRepo, env, api ? undefined : prMergeWords);
}

/** A project PR merge typed by hand (#159), read from the raw command: the one check of the server
 * layer (ui-control.js `handMerge`) and the hook (`handMergeInSession`). The merge words come
 * first, so `readRepo` (which may shell out) runs only for a merge-shaped command. Throws what
 * `readShell` throws. @param {string} cmd @param {string} dir the session's folder ("" unknown)
 * @param {string} fwDir the framework checkout @param {(dir: string) => string | null} readRepo
 * @param {(p: string) => string} real the caller's realpath (the path itself on failure)
 * @returns {boolean} */
export function handMergeIn(cmd, dir, fwDir, readRepo, real) {
  const r = readShell(cmd);
  const words = [...r.segs, ...r.subst].flat().join(" ");
  if (!/\bmerges?\b/.test(words) && !GRAPHQL_MERGE_RE.test(words)) return false;
  const fw = real(fwDir);
  return projectPrMergeIn(r.segs, dir ? real(dir) : "", fw, readRepo(fw), r);
}

/** @typedef {(w: string[], rest: string, inFolder: boolean, fwRepo: string | null, env: { repos: string[], literalDollars: boolean }) => boolean} SegmentHit */

/** `frameworkMergeIn`'s walk with the per-segment test `hit`.
 * @param {Seg[]} segs @param {string} cwd @param {string} frameworkDir
 * @param {string | null} frameworkRepo @param {{ comments?: string[], literalDollars?: boolean, subst?: Seg[] }} text
 * @param {SegmentHit} hit @returns {boolean} */
function mergeWalk(segs, cwd, frameworkDir, frameworkRepo, text, hit) {
  const fwRepo = frameworkRepo ? normRepo(frameworkRepo) : null;
  const ghSetters = [...segs, ...(text.subst ?? [])].filter(setsGhRepo);
  /** @param {Seg[]} run @param {string} start */
  const walk = (run, start) =>
    walkFolders(run, start, { ...text, frameworkDir, fwRepo, comments: text.comments ?? [], ghSetters, hit }); // prettier-ignore
  const top = walk(segs, cwd ? resolveDir("/", cwd) : "");
  if (top.merges) return true;
  return [...top.seen].some((d) => walk(text.subst ?? [], d).merges);
}

/** Walk `segs` from the folder `start` ("" unknown), one folder per shell scope (`scopeOf`): does
 * a segment merge on the framework, and which folders did the command's own shell pass through?
 * @param {Seg[]} segs @param {string} start
 * @param {{ comments: string[], literalDollars?: boolean, frameworkDir: string, fwRepo: string | null, ghSetters: Seg[], hit: SegmentHit }} o
 * @returns {{ merges: boolean, seen: Set<string> }} */
function walkFolders(segs, start, o) {
  const inFw = (/** @type {string} */ d) => o.frameworkDir !== "" && insideDir(d, o.frameworkDir);
  /** @type {Map<string, string>} */
  const dirs = new Map([["", start]]);
  /** A scope's folder; a child scope not seen yet starts in its parent's. @param {string} s @returns {string} */
  const dirOf = (s) => {
    const known = dirs.get(s);
    if (known !== undefined) return known;
    const inherited = dirOf(s.slice(0, s.lastIndexOf("/")));
    dirs.set(s, inherited);
    return inherited;
  };
  const seen = new Set([start]);
  const words = segs.map((seg) => stripRunWords(seg));
  for (const [i, w] of words.entries()) {
    const scope = scopeOf(segs[i] ?? []);
    const here = dirOf(scope);
    if (w[0] === "cd") {
      const to = cdTarget(w.slice(1), o.literalDollars === true);
      // A word the reader cannot resolve (`~`, `-`, `$VAR`) makes the folder unknown.
      const known = to !== null && (here !== "" || to.startsWith("/"));
      dirs.set(scope, known ? resolveDir(here || "/", to) : "");
      if (scope === "") seen.add(dirs.get(scope) ?? "");
      continue;
    }
    const rest = [...words.slice(i).map((x) => x.join(" ")), ...o.comments].join(" ");
    const env = { repos: ghEnvFor(segs[i] ?? [], o.ghSetters), literalDollars: o.literalDollars === true }; // prettier-ignore
    if (w.length && o.hit(w, rest, here !== "" && inFw(here), o.fwRepo, env))
      return { merges: true, seen };
  }
  return { merges: false, seen };
}

// ── dependencies ─────────────────────────────────────────────────────────────
/** Lifecycle verbs that write package.json or the lockfile. `update`/`upgrade`/`dedupe` re-pin, and
 * the denial message claims agents never re-pin — so the matcher has to agree with it. */
const DEP_VERBS = new Set([
  "add",
  "remove",
  "install",
  "i",
  "uninstall",
  "rm",
  "update",
  "upgrade",
  "up",
  "dedupe",
]);
/** Package-manager options that consume the NEXT token, so the verb is not where it looks. */
const DEP_VALUE_FLAGS = new Set([
  "-C",
  "--dir",
  "--cwd",
  "--prefix",
  "--filter",
  "-F",
  "--workspace",
  "-w",
]);
// A faithful sync mutates nothing — it installs exactly what the committed lockfile says.
const DEP_FAITHFUL_RE = /--frozen-lockfile|(^|[^\w])npm\s+ci(\s|$)/;

/**
 * The lifecycle verb one package-manager invocation actually runs, or null.
 *
 * A regex demanding the verb right after the binary missed every workspace shape —
 * `pnpm -C worker add x`, `pnpm --filter web update react`, `npm --workspace ui install x`,
 * `yarn workspace app add react` — which is precisely where an unintended lockfile change is
 * hardest to notice. So: find the manager, then walk past its options (and the values they eat) to
 * the first real token.
 * @param {string | Seg} seg a segment's words (or its text, split on white space)
 * @returns {string | null}
 */
export function packageManagerVerb(seg) {
  const tokens = typeof seg === "string" ? seg.trim().split(/\s+/).filter(Boolean) : seg;
  let i = tokens.findIndex((t) => ["pnpm", "npm", "yarn", "bun"].includes(t));
  if (i === -1) return null;
  i += 1;
  while (i < tokens.length) {
    const t = tokens[i] ?? "";
    if (t.startsWith("-")) {
      i += DEP_VALUE_FLAGS.has(t) ? 2 : 1;
      continue;
    }
    // `yarn workspace <name> <verb>` / `pnpm workspace <name> <verb>`
    if (t === "workspace" || t === "workspaces") {
      i += 2;
      continue;
    }
    return t;
  }
  return null;
}

/**
 * Does any segment mutate dependencies?
 *
 * Classified PER SEGMENT: testing the faithful-sync exemption against the whole string was
 * launderable, because `npm ci && npm install lodash` contains a faithful sync and the whole line
 * then read as faithful. A safe neighbour does not vouch for a risky one.
 * @param {Seg[]} segs @returns {boolean}
 */
export function depsIn(segs) {
  return segs.some((seg) => {
    const verb = packageManagerVerb(seg);
    return verb !== null && DEP_VERBS.has(verb) && !DEP_FAITHFUL_RE.test(seg.join(" "));
  });
}

// ── spend ────────────────────────────────────────────────────────────────────
/** Commands that call a metered model endpoint directly, recognised without any project setup.
 *
 * A live project learned this the hard way: an agent drained a prepay balance in one session,
 * batch-generating images before validating one and re-running an eval four times to chase a
 * difference inside its own noise floor. Nothing stopped it, because `Bash(curl *)` and
 * `Bash(node *)` are allow-listed — and a PreToolUse `ask` is the ONLY layer that overrides an
 * allow rule.
 *
 * These defaults are the floor: a project that spends money through its OWN scripts must say so,
 * because no framework can know that `scripts/eval.ts` costs $0.16 a run. */
// Case-INSENSITIVE: hostnames are, so `API.OPENAI.COM` reaches the same billed endpoint as
// `api.openai.com`. A matcher that only knows the lowercase spelling is a bypass anyone can hit by
// pasting a URL from documentation.
export const DEFAULT_SPEND_RE =
  /\b(api\.openai\.com|api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.groq\.com|api\.mistral\.ai|api\.cohere\.ai|openrouter\.ai|api\.replicate\.com|api\.elevenlabs\.io)\b/i;

/** Binaries that can actually RUN something (and therefore spend). Everything absent from this set
 * — grep, rg, sed, awk, cat, echo, ls, git, jq, find, pgrep — only INSPECTS, whatever it is holding
 * in its arguments. */
const RUNNERS = new Set([
  "pnpm",
  "npm",
  "npx",
  "pnpx",
  "yarn",
  "bun",
  "bunx",
  "node",
  "deno",
  "tsx",
  "ts-node",
  "python",
  "python3",
  "bash",
  "sh",
  "zsh",
  "curl",
  "wget",
  "make",
  // Runners that reach a network the same way the ones above do. Named explicitly rather than
  // left to the unknown-token path, because the hostname test below is now segment-scoped: an
  // executor absent from this set reads as prose and stays silent.
  "http",
  "httpie",
  "xh",
  "docker",
  "podman",
  "uv",
  "uvx",
  "pipx",
  "go",
  "cargo",
  "ruby",
  "php",
  "perl",
]);

/** Commands that PREFIX a real command without being one: the executable is further right. */
const SPEND_WRAPPERS = new Set([
  "rtk",
  "command",
  "env",
  "time",
  "nice",
  "nohup",
  "sudo",
  "xargs",
  "timeout",
]);

/*
 * Heredoc bodies. The reader skips a body fed to anything but a shell reading stdin: those bytes
 * are FILE CONTENT (`cat > report.md <<'EOF'`), and scanning them for spend produced the noisiest
 * false positive of all: an issue report ABOUT this gate quoted `curl https://api.openai.com/...`
 * as its own evidence, and writing the report asked for spend consent.
 *
 * The exemption is withheld exactly where the body IS executed. A substitution inside an UNQUOTED
 * delimiter runs — it comes back in `readShell` → `subst` and is read like any segment. A
 * quoted-delimiter body fed to a RUNNER (`bash <<'EOF'`, `python3 <<'EOF'` — stdin is a script)
 * comes back in `readShell` → `scripts` and is the whole haystack: a metered host inside a Python
 * script sits on a line whose first word is `import` or `urllib`, not a binary.
 */

/**
 * The token a segment would actually EXECUTE, or null if there is none.
 *
 * Consumes from the front repeatedly, because the prefixes stack: `rtk`, an env assignment, a
 * global flag and a bare duration can all sit in front of the real binary
 * (`timeout 300 pnpm eval:test` → `pnpm`). The reader has removed quotes and split `$(…)`,
 * backticks and grouping, so a quoted mention is an argument and never reaches this position.
 * @param {Seg} seg @returns {string | null}
 */
function segmentExecutable(seg) {
  for (const word of stripRunWords(seg)) {
    const t = word.replace(/^[({]+/, ""); // `{ pnpm eval:test; }` — the bracket is not the binary
    if (t === "") continue;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) continue; // FOO=1
    if (SPEND_WRAPPERS.has(t)) continue; // rtk / env / timeout / xargs …
    if (t.startsWith("-")) continue; // a global flag
    if (/^\d+[smh]?$/.test(t)) continue; // `timeout 300 …`
    return t;
  }
  return null;
}

/** Does this segment's executable actually RUN something? A bare name in RUNNERS, or an explicit
 * path/script the shell would execute (`./run.sh`, `/abs/bin/x`, `../x.mjs`,
 * `./node_modules/.bin/promptfoo`). A path-shaped token that is NOT anchored — `worker/src/ai.ts`
 * as it appears mid-sentence in a report — is prose.
 * @param {string | null} exe @returns {boolean} */
function isRunner(exe) {
  if (exe === null) return false;
  if (RUNNERS.has(exe)) return true;
  if (/^(\.{1,2}\/|\/|~\/)/.test(exe)) return true;
  return /\.(sh|bash|zsh|mjs|cjs)$/.test(exe);
}

/** Does this text hold a metered host or a usable pattern (substring, case ignored)?
 * @param {string} hay @param {string[]} usable */
function scriptSpends(hay, usable) {
  if (DEFAULT_SPEND_RE.test(hay)) return true;
  const low = hay.toLowerCase();
  return usable.some((p) => low.includes(p.toLowerCase()));
}

/** Does one runner segment hold a metered host or a pattern whose words appear in order?
 * @param {Seg} seg @param {string[]} usable */
function segmentSpends(seg, usable) {
  const text = seg.join(" ");
  if (DEFAULT_SPEND_RE.test(text)) return true;
  if (usable.length === 0) return false;
  // The executable is INCLUDED in the haystack, so `pnpm diagnose` can match its own runner.
  const tokens = text.toLowerCase().split(/\s+/).filter(Boolean);
  return usable.some((p) => {
    const parts = p.toLowerCase().split(/\s+/).filter(Boolean);
    let from = 0;
    for (const part of parts) {
      const hit = tokens.findIndex((t, k) => k >= from && t.includes(part));
      if (hit === -1) return false;
      from = hit + 1;
    }
    return parts.length > 0;
  });
}

/**
 * Does this command spend real money?
 *
 * ONE test, applied per SEGMENT, and only to a segment whose EXECUTABLE is a runner (`pnpm`,
 * `node`, `npx`, `curl`, `docker`, `./run.sh`, `./node_modules/.bin/promptfoo`, …). Within such a
 * segment two things count as spend: a DEFAULT metered hostname, and any of the PROJECT's own
 * declared patterns. A word of a real segment counts, quoted or not: `curl "https://api.openai.com/v1"`
 * is a runner holding the host as its argument.
 *
 * The hostname test used to run against the FULL command string, on the reasoning that a billed
 * endpoint anywhere is spend. That cost more than it bought. It bit live 2026-08-30 in a project
 * whose whole subject IS the OpenAI API: an agent writing its review report with
 * `cat > report.md <<'EOF' … https://api.openai.com/v1/images/edits …` was asked to confirm
 * spend — for writing a file. So were `grep -rn api.openai.com worker/src/` and a commit whose
 * MESSAGE named the endpoint. Every prompt was a false one, and the gate became noise on a
 * project that names that hostname all day.
 *
 * Naming a metered host to `grep` / `rg` / `sed` / `cat` / `echo` / `jq` / `git` — or inside a
 * heredoc body that is data — is INSPECTION or WRITING, never a call. Only an executor can spend.
 *
 * NARROWING, stated: an executor absent from RUNNERS and not written as an explicit path reads as
 * prose. RUNNERS therefore names the network-capable binaries explicitly; add to it rather than
 * reverting to the full-string test.
 *
 * Why the runner rule exists: a gate that fires on inspection trains approve-by-reflex, and reflex
 * approval is what lets the real spend through. That is not theory — it bit live. A pattern is
 * still matched as a plain substring per token (a project declares `scripts/eval.ts` or
 * `db:seed-images`, not regexes) and a multi-word pattern matches its words in order, so a pattern
 * appearing as an ARGUMENT to a runner still flags: in `node scripts/gen-assets.ts` the file IS the
 * thing being run.
 *
 * ACCEPTED OVER-ASK, stated rather than engineered away: `bash -c '…'`, `sh -c '…'` and `node -e
 * '…'` are runners, so a paid token quoted inside them asks. That is the fail-safe direction, and
 * it is consistent with the THREAT BOUNDARY note above — these gates are guardrails against drift,
 * not a sandbox against deliberate evasion.
 *
 * An unusable pattern is SKIPPED rather than fatal: a typo in a hand-edited config must not take
 * the whole gate down with it, and the remaining patterns still hold.
 * @param {Seg[]} segs the reader's segments and the substitutions that run (`readShell` → `segs`
 *   + `subst`) @param {{ intro: Seg, body: string }[]} scripts quoted-delimiter heredoc bodies
 *   (`readShell` → `scripts`) @param {string[]} [patterns] @returns {boolean}
 */
export function spendIn(segs, scripts, patterns = []) {
  const usable = patterns.filter((p) => typeof p === "string" && p.length > 0);
  // A script handed to an executor on stdin: no segment scoping, the executor runs all of it.
  for (const s of scripts)
    if (isRunner(segmentExecutable(s.intro)) && scriptSpends(s.body, usable)) return true;
  return segs.some((seg) => isRunner(segmentExecutable(seg)) && segmentSpends(seg, usable));
}

// ── raw issue writes ─────────────────────────────────────────────────────────
// The matcher and its message live in the dotted sibling (line cap); re-exported here so the
// permission layer and the hook import them from this one module.
export { rawIssueWriteDeny } from "./consequential.issue.js";

// ── branch creation ──────────────────────────────────────────────────────────
// Branch CREATION only. Listing, deleting and switching to an existing branch are not this.
//
// `worktree add` creates a branch in exactly two shapes: an explicit `-b/-B`, or the single-path
// form (git auto-creates a branch named after the path). The TWO-ARG form —
// `git worktree add <path> <existing-ref>` — checks out an existing ref and creates NOTHING; it is
// the worktree-discipline recipe's daily move, and flagging it froze the developer on ordinary
// isolated work (live bite 2026-08-20). `--detach` creates no branch in any shape.
//
// `--track` / `-t` creates a LOCAL branch from a remote one — it forks history exactly like -b
// does, and it reads like a checkout, which is what makes it easy to miss.
//
// STATED BOUNDARY, not an oversight: git's DWIM (`--guess`, on by default) also creates a local
// branch from `git switch <name>` when <name> exists on exactly one remote. Catching that needs
// repo state — does the local branch exist? — which no matcher here can know. Prompting on EVERY
// plain switch/checkout would fire on ordinary sub-agent work and train reflexive approval, which
// is worse than the gap. It is also the narrow case: the main loop cannot reach a plain switch at
// all (the role gate denies mutating git for it), and what DWIM materialises is a branch that
// already exists on the remote, not new history.

/** Does `git worktree add <args>` create a branch? @param {string[]} args the words after `add` */
function worktreeAddCreates(args) {
  if (args.some((x) => x === "-b" || x === "-B")) return true;
  if (args.some((x) => x.includes("--detach"))) return false;
  const k = args.findIndex((x) => !(x.startsWith("--") && x.length > 2));
  return k !== -1 && k === args.length - 1 && !(args[k] ?? "").startsWith("-");
}

/** Does one git segment (from its subcommand on) create a branch? @param {string[]} a */
function createsBranch(a) {
  const [sub = "", first = "", ...more] = a;
  const rest = [first, ...more];
  if (sub === "checkout" && /^-[bB]/.test(first)) return true;
  if (sub === "switch" && /^(?:-[cC]|--create)/.test(first)) return true;
  if ((sub === "checkout" || sub === "switch") && rest.some((x) => x === "-t" || x === "--track"))
    return true;
  if (sub === "branch") return branchWordsCreate(a.slice(1));
  return sub === "worktree" && first === "add" && worktreeAddCreates(more);
}

/** Does any segment create a branch? @param {Seg[]} segs @returns {boolean} */
export function branchCreateIn(segs) {
  return segs.some((seg) => gitReadings(seg).some(createsBranch));
}

// ── worktree creation ────────────────────────────────────────────────────────
// The tokenizer-based matcher and its message live in the dotted sibling (line cap); re-exported
// here so the permission layer and the hook import them from this one module.
export { WORKTREE_ADD_DENY } from "./consequential.worktree.js";
