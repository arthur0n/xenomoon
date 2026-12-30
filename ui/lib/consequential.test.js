// The push/merge/branch decision logic — the matrices the Codex plan review demanded in writing.
// Pure functions only; the hook-side wiring is smoke-tested by hand (payloads through the hooks),
// the decisions here are where a wrong answer ships.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "./test-temp-dir.js";
import { PUSH_AGENT, pushDecision, mergeDecision } from "./consequential.js";
import { readCommand } from "./consequential.read.js";
import { readBranchModel, deployReaching, branchCreationRoutine } from "./branch-doctrine.js";
import { writeWaysOfWorking } from "./ways-of-working.js";

/** Both policy values, typed for checkJs. @type {("ask" | "allow")[]} */
const POLICIES = ["ask", "allow"];

/** The routine push target, read by the reader. @param {string} cmd */
const pushTarget = (cmd) => readCommand(cmd).pushTarget;
/** Does the command spend? @param {string} cmd @param {string[]} [patterns] */
const spends = (cmd, patterns) => readCommand(cmd, { spendPatterns: patterns }).spend;

test("PUSH_RE: push shapes match, lookalikes do not", () => {
  for (const cmd of ["git push", "rtk git push", "git -C ../wt push", "x && git push", "git push;"])
    assert.equal(readCommand(cmd).push, true, cmd);
  for (const cmd of ["git pushd", "npm run push-docs", "echo git-push"])
    assert.equal(readCommand(cmd).push, false, cmd);
});

test("#337: a push wrapped in full-gate is still seen", () => {
  assert.equal(readCommand("full-gate git push").push, true);
});

test("#337: a project's own ./full-gate is its own program: its spend pattern still matches", () => {
  assert.equal(spends("./full-gate run", ["./full-gate"]), true);
});

test("#337: a project's own full-gate.js is plain node: its spend pattern still matches", () => {
  assert.equal(spends("node ./full-gate.js run", ["./full-gate.js"]), true);
  assert.equal(spends("node ./full-gate.js git push", ["./full-gate.js"]), true);
  assert.equal(readCommand("node ./full-gate.js git push").push, false);
});

test("pushTargetIn: ONLY the strict shape names a branch — everything else null (fail-closed)", () => {
  assert.equal(pushTarget("git push origin feat/42"), "feat/42");
  assert.equal(pushTarget("rtk git push origin feat/42"), "feat/42");
  assert.equal(pushTarget("git -C ../wt push origin fix-1"), "fix-1");
  assert.equal(pushTarget("git push -u origin feat/42"), "feat/42");
  assert.equal(pushTarget("git push --set-upstream origin main"), "main");
  for (const cmd of [
    "git push", // bare — target unstated
    "git push origin", // remote only
    "git push origin HEAD",
    "git push origin local:remote", // refspec — remote side is not this parser's guess to make
    "git push --force origin feat/42",
    "git push --force-with-lease origin feat/42",
    "git push --delete origin feat/42",
    "git push --mirror origin",
    "git push --all origin",
    "git push --tags origin main",
    "git push --repo origin main", // flag arity trap from the Codex review
    "git push -o ci.skip origin main",
    "git push origin main extra", // trailing token — not the shape
    'git push origin "feat/42"', // quoted — not the bare shape
    "git commit -m x && git push origin feat/42", // chained — the whole line must be the push
  ])
    assert.equal(pushTarget(cmd), null, cmd);
});

// #158: `cd <dir> && [rtk] git push [-u] <remote> <branch>` names the branch only when `dir` is a
// checkout of the session's project (`inProject`); every near-shape stays null, as today.
test("pushTarget: the cd shape names the branch only for a project checkout, in its exact form", () => {
  const inWt = { inProject: (/** @type {string} */ d) => d === "/p/wt" };
  const target = (/** @type {string} */ cmd) => readCommand(cmd, inWt).pushTarget;
  assert.equal(target("cd /p/wt && rtk git push -u origin fix/1"), "fix/1");
  assert.equal(target("cd /p/wt && git push origin fix/1"), "fix/1");
  assert.equal(pushTarget("cd /p/wt && git push origin fix/1"), null, "no project test: null");
  for (const cmd of [
    "cd /p/other && git push origin fix/1", // not a checkout of the project
    "cd wt && git push origin fix/1", // relative cd
    "cd /p/wt; git push origin fix/1",
    "cd /p/wt || git push origin fix/1",
    "cd /p/wt && git push origin fix/1 && echo done", // a third segment
    'cd "/p/wt" && git push origin fix/1', // quotes
    "cd $WT && git push origin fix/1", // expansion
    "cd /p/wt && git -C /p/wt push origin fix/1", // -C inside the cd shape
    "cd /p/wt && git push --force origin fix/1",
  ])
    assert.equal(target(cmd), null, cmd);
});

// #158 review: a qualified ref is compared literally with the deploy branch, so it gates (null) in
// every form; a cd folder that is not a plain normalised absolute path gates even when the
// checkout test would say yes (`git -C` resolves a symlink before `..`, the shell's `cd` does not).
test("pushTarget: a refs/ branch and a cd folder with ., .. or an empty segment name no target", () => {
  const any = { inProject: () => true };
  const target = (/** @type {string} */ cmd) => readCommand(cmd, any).pushTarget;
  assert.equal(
    target("cd /p/wt && git push origin fix/1"),
    "fix/1",
    "the plain shape still names it",
  );
  for (const cmd of [
    "git push origin refs/heads/main",
    "git -C /p/wt push origin refs/heads/main",
    "cd /p/wt && git push origin refs/heads/main",
    "cd /p/x/../wt && git push origin fix/1",
    "cd /p/./wt && git push origin fix/1",
    "cd /p/wt/ && git push origin fix/1",
    "cd /p//wt && git push origin fix/1",
    "cd / && git push origin fix/1",
  ])
    assert.equal(target(cmd), null, cmd);
});

// #239: the main session's push refusal has one text, mainGitRoute's (ui/lib/main-git-route.js),
// written by the caller that has the command; this decision carries no text of its own.
test("pushDecision: the orchestrator is denied under EVERY policy — routing, not policy", () => {
  for (const policy of POLICIES)
    for (const reaches of [true, false, null])
      assert.deepEqual(pushDecision("main", false, policy, reaches), {
        verdict: "deny",
        message: "",
      });
});

test("pushDecision: the author lanes are denied under EVERY policy — adversarial separation", () => {
  for (const agent of ["developer", "tester", "junior-analyst", "xenomoon:developer"])
    for (const policy of POLICIES) {
      const d = pushDecision(agent, true, policy, false);
      assert.equal(d.verdict, "deny", `${agent}/${policy}`);
      assert.match(d.message, /ready-to-push/);
    }
});

test("pushDecision: the push lane in our namespace passes, another plugin's namespace does not", () => {
  assert.equal(pushDecision(`xenomoon:${PUSH_AGENT}`, true, "ask", false).verdict, "allow");
  assert.equal(pushDecision(`other:${PUSH_AGENT}`, true, "ask", false).verdict, "deny");
});

test("pushDecision: the push lane — routine allowed, deploy/unknown rides policy", () => {
  // Routine work-branch push: allowed regardless of policy.
  assert.equal(pushDecision(PUSH_AGENT, true, "ask", false).verdict, "allow");
  assert.equal(pushDecision(PUSH_AGENT, true, "allow", false).verdict, "allow");
  // Deploy-reaching: ask by default, allow only by the opt-in (documented semantics — Codex #3).
  assert.equal(pushDecision(PUSH_AGENT, true, "ask", true).verdict, "ask");
  assert.equal(pushDecision(PUSH_AGENT, true, "allow", true).verdict, "allow");
  // Unknown target gates exactly like deploy-reaching.
  assert.equal(pushDecision(PUSH_AGENT, true, "ask", null).verdict, "ask");
  // Plugin-qualified dispatch name resolves to the same lane.
  assert.equal(pushDecision(`xenomoon:${PUSH_AGENT}`, true, "ask", false).verdict, "allow");
});

// Regression guard (#103, owner decision): a task-board approval never reaches this check, so every
// push prompt says so. Literal text on purpose: an emptied constant must turn these red.
const BOARD_NOTE = /A board approval does not reach this check: approve in this prompt, or stop\./;

test("push prompt #103: the top-level push ask says a board approval does not reach it", () => {
  assert.match(pushDecision(null, false, "ask", true).message, BOARD_NOTE);
});

test("push prompt #103: the sub-agent (unknown) and push-lane asks say it too", () => {
  assert.match(pushDecision(null, true, "ask", null).message, BOARD_NOTE);
  assert.match(pushDecision(PUSH_AGENT, true, "ask", true).message, BOARD_NOTE);
});

// #182: every push refusal and ask names the one rule — a project session publishes through the
// publish tool, a plain terminal through the senior-analyst with push-method.
test("push texts #182: all four name the publish tool (project session) and push-method (terminal)", () => {
  const texts = {
    OTHER_AGENT_PUSH_DENY: pushDecision("developer", true, "ask", false).message,
    PUSH_LANE_ASK: pushDecision(PUSH_AGENT, true, "ask", true).message,
    UNKNOWN_AGENT_PUSH_ASK: pushDecision(null, true, "ask", true).message,
    TOP_LEVEL_PUSH_ASK: pushDecision(null, false, "ask", true).message,
  };
  for (const [name, text] of Object.entries(texts)) {
    assert.match(text, /mcp__ui__publish/, name);
    assert.match(text, /push-method/, name);
  }
});

test("pushDecision: the unnamed surface (hooks) never hard-denies — ask or allow only", () => {
  for (const isSub of [true, false])
    for (const policy of POLICIES)
      for (const reaches of [true, false, null]) {
        const v = pushDecision(null, isSub, policy, reaches).verdict;
        assert.notEqual(v, "deny", `null/${isSub}/${policy}/${reaches}`);
      }
  assert.equal(pushDecision(null, true, "ask", null).verdict, "ask");
  assert.equal(pushDecision(null, true, "allow", true).verdict, "allow");
  assert.equal(pushDecision(null, false, "ask", false).verdict, "allow"); // routine is routine here too
});

test("MERGE_RE: PR-merge/promote commands, not git merge", () => {
  for (const cmd of [
    "gh pr merge 12 --squash",
    "rtk gh pr merge 12",
    "issuekit pr merge 12 --when-green",
    "node /x/ui/server/cli/issuekit.js pr merge 12",
    "issuekit promote",
    "echo hi && gh pr merge 9",
  ])
    assert.equal(readCommand(cmd).merge, true, cmd);
  for (const cmd of [
    "git merge origin/main",
    "issuekit branch prune --apply",
    "issuekit cleanup --apply",
    "gh pr view 12",
  ])
    assert.equal(readCommand(cmd).merge, false, cmd);
});

test("mergeDecision: workers denied under every policy; main rides policy.merge", () => {
  for (const policy of POLICIES) {
    assert.equal(mergeDecision("developer", true, policy).verdict, "deny");
    assert.equal(mergeDecision(null, true, policy).verdict, "deny");
  }
  assert.equal(mergeDecision("main", false, "ask").verdict, "ask");
  assert.equal(mergeDecision("main", false, "allow").verdict, "allow");
  assert.equal(mergeDecision(null, false, "ask").verdict, "ask");
});

test("BRANCH_CREATE_RE: worktree add of an EXISTING branch is not branch creation", () => {
  for (const cmd of [
    "git worktree add ../wt fix/42", // the worktree-discipline recipe — the 2026-08-20 freeze
    "rtk git worktree add ../wt existing",
    "git worktree add --detach ../wt",
  ])
    assert.equal(readCommand(cmd).branchCreate, false, cmd);
  for (const cmd of [
    "git worktree add ../wt", // single-path form auto-creates a branch
    "git worktree add -b new ../wt",
    "git worktree add -b new ../wt origin/main",
    "git checkout -b x",
    "git switch -c x",
    "git checkout --track origin/x",
    "git branch new-thing",
  ])
    assert.equal(readCommand(cmd).branchCreate, true, cmd);
  for (const cmd of ["git switch main", "git branch -d old", "git branch --list"])
    assert.equal(readCommand(cmd).branchCreate, false, cmd);
});

test("branchCreationRoutine: a pull-request way sanctions branches, the rest gates", () => {
  const d = (/** @type {import("./ways-of-working.js").Way} */ model) => ({
    model,
    prod: "main",
    dev: "main",
    worktrees: model !== "push-to-main",
  });
  assert.equal(branchCreationRoutine(d("pr-into-main")), true);
  assert.equal(branchCreationRoutine(d("pr-into-develop")), true);
  assert.equal(branchCreationRoutine(d("push-to-main")), false); // push-to-main keeps no branches
  assert.equal(branchCreationRoutine(null), false); // no recorded way: nothing to check against
});

test("readBranchModel + deployReaching: the waysOfWorking block draws the line, fail-closed", () => {
  const dir = testTempDir("xm-bm-");
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  // No block → null → every push gates.
  assert.equal(readBranchModel(dir), null);
  assert.equal(deployReaching("feat/42", null), null);

  assert.ok(writeWaysOfWorking(dir, { way: "pr-into-main", main: "main", goLive: "ci" }));
  const prMain = readBranchModel(dir);
  assert.deepEqual(prMain, { model: "pr-into-main", prod: "main", dev: "main", worktrees: true });
  assert.equal(deployReaching("feat/42", prMain), false); // routine
  assert.equal(deployReaching("main", prMain), true); // lands on main
  assert.equal(deployReaching(null, prMain), null); // unnameable target gates

  const dev = { way: "pr-into-develop", main: "production", develop: "develop", goLive: "none" };
  assert.ok(writeWaysOfWorking(dir, dev));
  const viaDevelop = readBranchModel(dir);
  assert.deepEqual(viaDevelop, {
    model: "pr-into-develop",
    prod: "production",
    dev: "develop",
    worktrees: true,
  });
  assert.equal(deployReaching("develop", viaDevelop), false);
  assert.equal(deployReaching("production", viaDevelop), true);

  assert.ok(writeWaysOfWorking(dir, { way: "push-to-main", main: "trunk-x", goLive: "none" }));
  assert.deepEqual(readBranchModel(dir), {
    model: "push-to-main",
    prod: "trunk-x",
    dev: "trunk-x",
    worktrees: false,
  });

  // An invalid block → null → gate.
  writeFileSync(
    path.join(dir, ".xenomoon", "settings.json"),
    JSON.stringify({ waysOfWorking: { way: "pr-main", main: "main", goLive: "ci" } }),
  );
  assert.equal(readBranchModel(dir), null);
  // Empty projectDir → null.
  assert.equal(readBranchModel(""), null);
});

test("an old branch-model file with no waysOfWorking block gates every push and branch", () => {
  const dir = testTempDir("xm-bm-old-");
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(dir, ".xenomoon", "branch-model"), "pr-main\nprod=main\n");
  const doctrine = readBranchModel(dir);
  assert.equal(doctrine, null);
  assert.equal(deployReaching("feat/42", doctrine), null);
  assert.equal(branchCreationRoutine(doctrine), false);
});

// ── spend ────────────────────────────────────────────────────────────────────
// The live patterns of a project that actually spends, used verbatim below so these tests fail
// the way the real gate would.
const SPEND_PATTERNS = [
  "gen:assets",
  "gen-assets.ts",
  "promptfoo eval",
  "eval:test",
  "eval:real-vision",
  "eval:vision",
  "gen-facts.ts",
  "gen:facts",
  "diagnose.ts",
  "pnpm diagnose",
];

test("spendIn: metered hostnames spend from any RUNNER segment", () => {
  for (const cmd of [
    "curl https://api.openai.com/v1/chat",
    "curl -s 'https://API.OPENAI.COM/v1'",
    `node -e "fetch('https://generativelanguage.googleapis.com/x')"`,
    "x && curl https://api.anthropic.com/v1",
  ])
    assert.equal(spends(cmd, []), true, cmd);
  assert.equal(spends("curl https://example.com/api", []), false);
});

test("spendIn: project patterns need the RUNNER position — inspection never asks", () => {
  for (const cmd of [
    'grep -rn "eval:test" docs/',
    "rtk grep eval:test .",
    "rg gen-assets.ts src/",
    'sed -i "" s/eval:test/eval:paid/g package.json',
    "cat docs/gen-facts.ts.md",
    "echo pnpm diagnose",
    'pgrep -fl "gen-assets"',
    "ls scripts/ | grep diagnose.ts",
    'git log -S"eval:test"',
    `jq '.scripts["eval:test"]' package.json`,
  ])
    assert.equal(spends(cmd, SPEND_PATTERNS), false, cmd);
  for (const cmd of [
    "pnpm -C worker eval:test",
    "npm run eval:test",
    "node scripts/gen-assets.ts",
    "tsx gen-assets.ts",
    "npx promptfoo eval -c f.yaml",
    "pnpm diagnose",
  ])
    assert.equal(spends(cmd, SPEND_PATTERNS), true, cmd);
});

test("spendIn: the runner survives rtk, env prefixes, chains, subshells and redirects", () => {
  for (const cmd of [
    "rtk pnpm -C worker eval:test",
    "FOO=1 pnpm eval:test",
    "env FOO=1 pnpm eval:test",
    "timeout 300 pnpm eval:test",
    "cd worker && pnpm eval:test",
    "(cd worker && pnpm eval:test)",
    "echo $(pnpm eval:test)",
    "pnpm eval:test 2>&1 | tee log",
    "pnpm eval:test\npnpm gen:facts",
  ])
    assert.equal(spends(cmd, SPEND_PATTERNS), true, cmd);
  for (const cmd of [
    "pnpm ls | grep eval:test",
    "git status && grep -rn eval:test docs/",
    'cat a.md | rg "promptfoo eval"',
  ])
    assert.equal(spends(cmd, SPEND_PATTERNS), false, cmd);
});

test("spendIn: pattern shapes — script name, path-as-argument, multiword with workspace flags", () => {
  assert.equal(spends("pnpm --filter web gen:assets", SPEND_PATTERNS), true);
  assert.equal(spends("pnpm -C worker diagnose", ["pnpm diagnose"]), true);
  assert.equal(spends("./node_modules/.bin/promptfoo eval", SPEND_PATTERNS), true);
  assert.equal(spends("node ./scripts/gen-assets.ts", SPEND_PATTERNS), true);
  assert.equal(spends('pnpm -C worker "eval:test"', SPEND_PATTERNS), true);
  assert.equal(spends("pnpm run build", ["pnpm diagnose"]), false);
  assert.equal(spends("pnpm install", SPEND_PATTERNS), false);
});

test("spendIn: unusable patterns are skipped, never fatal", () => {
  // A hand-edited config can hold junk; the gate skips it and the good patterns still hold.
  const junk = /** @type {string[]} */ (/** @type {unknown} */ (["", null, 42, "eval:test"]));
  const allJunk = /** @type {string[]} */ (/** @type {unknown} */ ([null, 42]));
  assert.equal(spends("pnpm eval:test", junk), true);
  assert.equal(spends("pnpm build", allJunk), false);
  assert.equal(spends("pnpm eval:test"), false);
});

test("spendIn: a metered hostname NAMED by an inspector is not a call", () => {
  // Live bite 2026-08-30, on a project whose whole subject is the OpenAI API: the hostname test
  // ran against the FULL command string, so reading, searching and describing the endpoint all
  // asked for spend consent. Every one of these is a false prompt, and false prompts are how a
  // human learns to approve without reading.
  for (const cmd of [
    'grep -rn "api.openai.com" worker/src/',
    "rtk grep -rn api.openai.com docs/",
    "rg openrouter.ai .",
    "cat docs/api.openai.com.md",
    'git commit -m "fix: drop the api.openai.com fallback"',
    'git log -S"api.anthropic.com"',
    "sed -n 1,40p vendor/api.openai.com.json",
    'jq ".hosts[\\"api.openai.com\\"]" config.json',
    "echo api.openai.com",
  ])
    assert.equal(spends(cmd, SPEND_PATTERNS), false, cmd);
});

test("spendIn: a DATA heredoc body is a document, not a command", () => {
  // The report that documented this very bug quoted `curl https://api.openai.com/...` as its own
  // evidence — and writing it asked for spend. A quoted-delimiter heredoc feeding a non-executor
  // is file content; the shell runs none of it.
  const report = [
    "mkdir -p .xenomoon/handoffs && cat > .xenomoon/handoffs/review.md <<'EOF'",
    "# Review",
    "F2: the code falls back to https://api.openai.com/v1/images/edits",
    "Reproduce with:",
    "curl https://api.openai.com/v1/images/edits -d @p.json",
    "EOF",
  ].join("\n");
  assert.equal(spends(report, SPEND_PATTERNS), false);
  assert.equal(spends("tee r.md <<'EOF'\npnpm eval:test\nEOF", SPEND_PATTERNS), false);

  // Withheld exactly where the body IS executed: stdin to a runner, or an unquoted delimiter
  // (which expands, so a substitution inside it runs).
  assert.equal(spends("bash <<'EOF'\ncurl https://api.openai.com/v1\nEOF", []), true);
  assert.equal(spends("python3 <<'EOF'\nimport x  # api.openai.com\nEOF", []), true);
  assert.equal(spends("cat > r.md <<EOF\n$(pnpm eval:test)\nEOF", SPEND_PATTERNS), true);
});

test("spendIn: markdown prose never reads as an executable", () => {
  // Report bodies are bullets and backticked paths. `- \`worker/src/ai.ts\`` skipped the `-` as a
  // flag and landed on a path-shaped token, which the old path-shape heuristic called a runner.
  for (const cmd of [
    "- `worker/src/ai/responses.ts:495` calls https://api.openai.com/v1",
    "* see scripts/gen-assets.ts for the batch",
    "3. the eval:test target hits openrouter.ai",
    "> quoted: api.mistral.ai is the fallback",
    "# api.groq.com notes",
    "| host | api.cohere.ai |",
  ])
    assert.equal(spends(cmd, SPEND_PATTERNS), false, cmd);
});

test("spendIn: grouping and network runners still spend", () => {
  assert.equal(spends("( pnpm eval:test )", SPEND_PATTERNS), true);
  assert.equal(spends("{ pnpm diagnose; }", SPEND_PATTERNS), true);
  assert.equal(spends("echo $(pnpm diagnose)", SPEND_PATTERNS), true);
  assert.equal(spends("docker run img curl https://api.openai.com/v1", []), true);
  assert.equal(spends("http POST https://api.openai.com/v1", []), true);
  assert.equal(spends("timeout 300 rtk pnpm eval:test", SPEND_PATTERNS), true);
});

// ── frameworkMerge (#99): a merge on the framework repo ──────────────────────
const FW = "/work/acme-forge";
const PROJ = "/work/alpha-project";
/** @param {string} cmd @param {string} cwd @param {string | null} [repo] */
const fwMerge = (cmd, cwd, repo = "acme/forge") =>
  readCommand(cmd, { cwd, frameworkDir: FW, frameworkRepo: repo }).frameworkMerge;

test("frameworkMergeIn: a PR merge is the framework's when the folder is inside it", () => {
  assert.equal(fwMerge("gh pr merge 12", FW), true);
  assert.equal(fwMerge("gh pr merge 12", `${FW}/ui/lib`), true);
  assert.equal(fwMerge("gh pr merge 12", PROJ), false);
});

test("frameworkMergeIn: an explicit repo decides alone, case-insensitively", () => {
  assert.equal(fwMerge("gh pr merge 12 -R acme/forge", PROJ), true);
  assert.equal(fwMerge("gh pr merge 12 --repo=ACME/FORGE", PROJ), true);
  assert.equal(fwMerge("gh pr merge 12 -R alpha-org/beta", FW), false);
});

test("frameworkMergeIn: issuekit promote follows the folder", () => {
  assert.equal(fwMerge("issuekit promote", FW), true);
  assert.equal(fwMerge("issuekit promote", PROJ), false);
});

test("frameworkMergeIn: issuekit pr merge is the supported door, not a framework merge (#105)", () => {
  assert.equal(fwMerge("issuekit pr merge 12", FW), false);
  assert.equal(fwMerge("node /x/ui/server/cli/issuekit.js pr merge 12 -R acme/forge", PROJ), false);
  assert.equal(fwMerge("rtk issuekit pr merge https://github.com/acme/forge/pull/7", PROJ), false);
  // Another door in the same command is still a framework merge.
  assert.equal(fwMerge("issuekit pr merge 12 && gh pr merge 13", FW), true);
  assert.equal(fwMerge("issuekit pr merge 12; gh pr merge 13 -R acme/forge", PROJ), true);
});

test("frameworkMergeIn: gh api merge endpoints are decided by the repo in the path", () => {
  for (const cmd of [
    "gh api repos/acme/forge/merges -f base=main -f head=x",
    "gh api -X PUT repos/acme/forge/pulls/7/merge",
  ]) {
    assert.equal(fwMerge(cmd, PROJ), true, cmd);
    assert.equal(fwMerge(cmd.replace("acme/forge", "alpha-org/beta"), FW), false, cmd);
  }
});

test("frameworkMergeIn: a folder named in the command counts, an unknown one does not", () => {
  assert.equal(fwMerge(`cd ${FW} && gh pr merge 3`, PROJ), true);
  assert.equal(fwMerge("cd ~ && gh pr merge 3", FW), false);
});

test("frameworkMergeIn: a cd path is read as one shell word, so a spaced folder counts", () => {
  const spaced = "/work/framework install";
  /** @param {string} cmd @param {string} cwd */
  const at = (cmd, cwd) =>
    readCommand(cmd, { cwd, frameworkDir: spaced, frameworkRepo: "acme/forge" }).frameworkMerge;
  for (const word of [
    `"${spaced}"`,
    `'${spaced}'`,
    "/work/framework\\ install",
    "/work/'framework install'/ui",
    '/work/"framework "install',
  ])
    assert.equal(at(`cd ${word} && gh pr merge 7 --squash`, "/work/project"), true, word);
  // Inside double quotes a backslash before a plain letter stays: that is another folder.
  assert.equal(at('cd "/work/framework\\ install" && gh pr merge 7', "/work/project"), false);
  // Unreadable words leave the folder unknown, even from inside the framework.
  for (const word of [
    '"$HOME/x"',
    "$(pwd)",
    "`pwd`",
    "~/x",
    "-",
    '"/work/framework install',
    "/work/framework install",
    '""',
  ])
    assert.equal(at(`cd ${word} && gh pr merge 7`, spaced), false, word);
  // Single quotes keep `$` literal; a \-escaped `$` in double quotes is literal too.
  assert.equal(at("cd '/work/framework install/$x' && gh pr merge 7", "/work/project"), true);
  assert.equal(at('cd "/work/framework install/\\$x" && gh pr merge 7', "/work/project"), true);
});

test("frameworkMergeIn: git -C changes only its own segment, never a later merge", () => {
  assert.equal(fwMerge(`rtk git -C ${FW} fetch && rtk gh pr merge 3`, PROJ), false);
  assert.equal(fwMerge(`git -C ${FW} status && gh pr merge 7`, PROJ), false);
  assert.equal(fwMerge(`git -C ${PROJ} status && gh pr merge 7`, FW), true);
});

test("frameworkMergeIn: a leading wrapper does not hide the merge", () => {
  for (const pre of ["command ", "env GH_X=1 ", "GH_X=1 ", "time ", "nohup ", "rtk proxy env "]) {
    assert.equal(fwMerge(`${pre}gh pr merge 3`, FW), true, pre);
    assert.equal(fwMerge(`${pre}gh pr merge 3 -R acme/forge`, PROJ), true, pre);
    assert.equal(fwMerge(`${pre}issuekit promote`, FW), true, pre);
    assert.equal(fwMerge(`${pre}gh pr merge 3`, PROJ), false, pre);
  }
  assert.equal(fwMerge("cd /tmp && GH_X='a b' gh pr merge 3 --repo acme/forge", PROJ), true);
});

test("frameworkMergeIn: quoted repo flags and a PR URL name the repo", () => {
  assert.equal(fwMerge('gh pr merge 3 -R "acme/forge"', PROJ), true);
  assert.equal(fwMerge("gh pr merge 3 --repo='acme/forge'", PROJ), true);
  assert.equal(fwMerge("gh pr merge https://github.com/acme/forge/pull/7", PROJ), true);
  assert.equal(fwMerge('gh pr merge "https://github.com/Acme/Forge/pull/7" --squash', PROJ), true);
  assert.equal(fwMerge("gh pr merge https://github.com/alpha-org/beta/pull/7", FW), false);
  assert.equal(fwMerge("gh pr merge https://github.com/acme/forge/pull/7", PROJ, null), false);
});

test("frameworkMergeIn: auto-merge and GraphQL merge mutations", () => {
  assert.equal(fwMerge("gh pr merge 3 --auto --squash", FW), true);
  const q = (/** @type {string} */ m) =>
    `gh api graphql -f query='mutation { ${m}(input: {pullRequestId: "PR_x"}) { clientMutationId } }'`;
  for (const m of ["mergePullRequest", "enablePullRequestAutoMerge"]) {
    assert.equal(fwMerge(q(m), FW), true, m);
    assert.equal(fwMerge(`command ${q(m)}`, FW), true, m);
    // A node id does not name the repo: from a project folder only a named repo counts.
    assert.equal(fwMerge(q(m), PROJ), false, m);
    assert.equal(fwMerge(`${q(m)} -F owner=x # acme/forge`, PROJ), true, m);
  }
  const multi = "gh api graphql -f query='\nmutation {\n  mergePullRequest(input: {}) { x }\n}'";
  assert.equal(fwMerge(multi, FW), true, "a query over several lines");
  assert.equal(fwMerge("gh api graphql -f query='{ viewer { login } }'", FW), false);
});

test("frameworkMergeIn: with no known repo the folder test still decides", () => {
  assert.equal(fwMerge("gh pr merge 3", FW, null), true);
  assert.equal(fwMerge("gh pr merge 3 -R acme/forge", PROJ, null), false);
});

test("frameworkMergeIn: commands that merge nothing are false inside the framework", () => {
  assert.equal(fwMerge("gh pr view 12", FW), false);
  assert.equal(fwMerge("gh pr list", FW), false);
});
