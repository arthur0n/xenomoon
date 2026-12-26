// classifyConsequential gives a framework merge the hook's answer (#99): denied whatever policy.merge
// says, while a merge in the project is classified by mergeDecision as before.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// config.js resolves PROJECT_DIR at import: point it at a throwaway project first.
// It is `<wsRoot>/app`, so one test can make it a workspace child.
const wsRoot = mkdtempSync(path.join(tmpdir(), "xm-uicontrol-"));
const project = path.join(wsRoot, "app");
mkdirSync(project);
process.env.GAME_DIR = project;
after(() => {
  rmSync(wsRoot, { recursive: true, force: true });
});

const { classifyConsequential, preToolGate, uiControlAllow, HAND_MERGE_DENY } =
  await import("./ui-control.js");
const { FRAMEWORK_DIR, ISSUEKIT, LIBRARY_TOOL, getActionPolicy } = await import("./config.js");
const { FRAMEWORK_MERGE_DENY, WORKTREE_ADD_DENY, mergeDecision, rawIssueWriteDeny } =
  await import("../../lib/consequential.js");
const { SUBAGENT_MERGE_DENY } = await import("../../lib/consequential.js");
const { frameworkRepo } = await import("../../lib/framework-remote.js");

/** The server gate for one Bash command from `agent`; no human is ever asked here.
 * @param {string} command @param {string} agent */
const serverGate = (command, agent) =>
  preToolGate({
    session: { autonomousActive: true },
    waitFor: async () => ({ allow: false }),
    log: () => {},
    toolName: "Bash",
    input: { command },
    agent,
  });

test("a raw issue write is refused for the main agent and for a sub-agent; a read passes", async () => {
  for (const agent of ["main", "developer", "xenomoon:qa"]) {
    const r = await serverGate("rtk gh issue comment 3 -b hi", agent);
    assert.deepEqual(
      r,
      { behavior: "deny", message: rawIssueWriteDeny("gh issue comment", ISSUEKIT) },
      agent,
    );
    const api = await serverGate("gh api -X PATCH repos/o/r/issues/3 -f state=closed", agent);
    assert.equal(api?.behavior, "deny", agent);
    assert.equal(await serverGate("gh issue view 3 --json labels", agent), null, agent);
    assert.equal(await serverGate("gh api repos/o/r/issues/3/comments", agent), null, agent);
  }
});

const allowMerges = { ...getActionPolicy(), merge: /** @type {const} */ ("allow") };

test("a PR merge run in the framework folder is denied even with merge policy allow", () => {
  const r = classifyConsequential(`cd ${FRAMEWORK_DIR} && gh pr merge 12`, allowMerges, "main");
  assert.deepEqual(r.denials, [FRAMEWORK_MERGE_DENY]);
  assert.deepEqual(r.questions, []);
});

test("a GraphQL merge run in the framework folder is denied too", () => {
  for (const mutation of ["mergePullRequest", "enablePullRequestAutoMerge"]) {
    const cmd = `cd ${FRAMEWORK_DIR} && gh api graphql -f query="mutation { ${mutation}(input: {}) { clientMutationId } }"`;
    const r = classifyConsequential(cmd, allowMerges, "main");
    assert.deepEqual(r.denials, [FRAMEWORK_MERGE_DENY], mutation);
  }
});

test("a framework PR merge by another door is denied with the message that names the door", () => {
  for (const cmd of [
    `cd ${FRAMEWORK_DIR} && gh pr merge 12 --squash`,
    `cd ${FRAMEWORK_DIR} && gh api -X PUT repos/{owner}/{repo}/pulls/12/merge`,
  ]) {
    const r = classifyConsequential(cmd, allowMerges, "main");
    assert.deepEqual(r.denials, [FRAMEWORK_MERGE_DENY], cmd);
    assert.match(FRAMEWORK_MERGE_DENY, /only through `issuekit pr merge <PR#>`/);
  }
});

/** What policy.merge alone answers for `agent` (no rule of #159 involved).
 * @param {"allow" | "ask"} merge @param {string} agent */
const byPolicy = (merge, agent) => {
  const d = mergeDecision(agent, agent !== "main", merge);
  if (d.verdict === "deny") return { denials: [d.message], questions: [], kinds: [] };
  return d.verdict === "ask"
    ? { denials: [], questions: [d.message], kinds: ["merge"] }
    : { denials: [], questions: [], kinds: [] };
};

test("a framework PR merge through issuekit pr merge keeps its door under policy.merge (#105, #159)", () => {
  for (const merge of /** @type {const} */ (["allow", "ask"])) {
    const policy = { ...getActionPolicy(), merge };
    for (const agent of ["main", "developer"]) {
      const fw = classifyConsequential(
        `cd ${FRAMEWORK_DIR} && issuekit pr merge 12`,
        policy,
        agent,
      );
      assert.deepEqual(fw, byPolicy(merge, agent), `${merge} ${agent}`);
    }
  }
  const pass = classifyConsequential(
    `cd ${FRAMEWORK_DIR} && issuekit pr merge 12`,
    allowMerges,
    "main",
  );
  assert.deepEqual(pass, { denials: [], questions: [], kinds: [] });
});

// #159: in a project session the project's PR merges only through the publish tool.
const HAND_MERGES = [
  "gh pr merge 12",
  "rtk gh pr merge 12 --squash",
  "issuekit pr merge 12 --when-green",
  `node ${ISSUEKIT} pr merge 12`,
  "gh api -X PUT repos/o/r/pulls/12/merge",
  'echo "$(gh pr merge 12)"',
];

test("a project PR merge typed by the main agent is refused with the publish tool's name, whatever policy.merge says", () => {
  for (const merge of /** @type {const} */ (["allow", "ask"])) {
    const policy = { ...getActionPolicy(), merge };
    for (const cmd of HAND_MERGES)
      assert.deepEqual(
        classifyConsequential(cmd, policy, "main"),
        { denials: [HAND_MERGE_DENY], questions: [], kinds: [] },
        `${merge}: ${cmd}`,
      );
  }
  assert.match(HAND_MERGE_DENY, /Call the publish tool \(mcp__ui__publish\).*Nothing was run\.$/);
});

test("a project PR merge typed by a sub-agent keeps the sub-agent's refusal", () => {
  for (const cmd of HAND_MERGES)
    assert.deepEqual(classifyConsequential(cmd, allowMerges, "developer").denials, [SUBAGENT_MERGE_DENY], cmd); // prettier-ignore
});

test("the server refuses a hand merge before any approval card is built", async () => {
  let cards = 0;
  const r = await preToolGate({
    session: { autonomousActive: false },
    waitFor: async () => ({ allow: !!++cards }),
    log: () => {},
    toolName: "Bash",
    input: { command: "issuekit pr merge 12 --when-green" },
    agent: "main",
  });
  assert.deepEqual(r, { behavior: "deny", message: HAND_MERGE_DENY });
  assert.equal(cards, 0);
});

test("issuekit promote and a framework merge named by --repo are not refused by the #159 rule", () => {
  const ask = { ...getActionPolicy(), merge: /** @type {const} */ ("ask") };
  for (const cmd of ["issuekit promote", "issuekit promote --from merge-train --to main"])
    assert.deepEqual(classifyConsequential(cmd, ask, "main"), byPolicy("ask", "main"), cmd);
  const fw = frameworkRepo(FRAMEWORK_DIR);
  assert.ok(fw, "the framework checkout has a publishing remote");
  assert.deepEqual(
    classifyConsequential(`issuekit pr merge 12 --repo ${fw}`, ask, "main"),
    byPolicy("ask", "main"),
  );
});

// Branch creation (#124): the question rides the waysOfWorking block, worded in Git terms.
const { writeWaysOfWorking } = await import("../../lib/ways-of-working.js");
const askBranches = { ...getActionPolicy(), branchCreate: /** @type {const} */ ("ask") };

test("creating a branch asks with no recorded way, naming the settings block in Git terms", () => {
  const r = classifyConsequential("git checkout -b feat/1", askBranches, "main");
  assert.deepEqual(r.kinds, ["branch-create"]);
  const q = r.questions[0] ?? "";
  assert.match(q, /pushed straight to main, or no way is recorded/);
  assert.match(q, /`\.xenomoon\/settings\.json` `waysOfWorking`/);
  assert.doesNotMatch(q, /trunk|pr-main|staged|branch-model|branch model/);
});

test("creating a branch asks under push-to-main and passes under a pull-request way", () => {
  assert.ok(writeWaysOfWorking(project, { way: "push-to-main", main: "main", goLive: "none" }));
  assert.deepEqual(classifyConsequential("git switch -c x", askBranches, "main").kinds, [
    "branch-create",
  ]);
  assert.ok(writeWaysOfWorking(project, { way: "pr-into-main", main: "main", goLive: "ci" }));
  assert.deepEqual(classifyConsequential("git switch -c x", askBranches, "main").kinds, []);
});

// #194: a listing chain and the issuekit worktree verb ask nothing under push-to-main.
test("a git branch listing chain and issuekit worktree ask nothing under push-to-main", () => {
  assert.ok(writeWaysOfWorking(project, { way: "push-to-main", main: "main", goLive: "none" }));
  for (const cmd of [
    "rtk git diff ui/lib/x.js | head -30; rtk git branch -vv | head -3",
    "issuekit worktree 194",
  ]) {
    const r = classifyConsequential(cmd, askBranches, "main");
    assert.deepEqual(r.kinds, [], cmd);
    assert.deepEqual(r.questions, [], cmd);
    assert.deepEqual(r.denials, [], cmd);
  }
});

// A hand-typed `git worktree add` is refused for every agent and never reaches the branch ask.
test("a typed git worktree add is denied for main and a sub-agent with no branch-create ask; list and issuekit pass", () => {
  for (const agent of ["main", "developer"]) {
    for (const cmd of [
      "git worktree add -b x ../w origin/main",
      "git worktree add ../w existing",
      'sh -c "git worktree add ../w b"',
    ]) {
      const r = classifyConsequential(cmd, askBranches, agent);
      assert.ok(r.denials.includes(WORKTREE_ADD_DENY), `${agent}: ${cmd}`);
      assert.ok(!r.kinds.includes("branch-create"), `${agent}: ${cmd}`);
    }
    for (const cmd of [
      "git worktree list",
      'grep "git worktree add" notes.md',
      `node ${FRAMEWORK_DIR}/ui/server/cli/issuekit.js worktree 12`,
    ]) {
      const r = classifyConsequential(cmd, askBranches, agent);
      assert.ok(!r.denials.includes(WORKTREE_ADD_DENY), `${agent}: ${cmd}`);
    }
  }
});

// #124: no agent edits tasks.json / settings.json directly; other .xenomoon files keep today's rules.
test("an edit of tasks.json or settings.json is denied for every agent; debrief-queue and reads are not", async () => {
  const { protectedStateDeny } = await import("../../lib/project-paths.js");
  /** @param {string} toolName @param {Record<string, unknown>} input @param {string} agent */
  const gate = (toolName, input, agent) =>
    preToolGate({
      session: {},
      waitFor: async () => ({ allow: false }),
      log: () => {},
      toolName,
      input,
      agent,
    });
  for (const agent of ["main", "developer"]) {
    const tasks = await gate("Edit", { file_path: ".xenomoon/tasks.json" }, agent);
    assert.deepEqual(tasks, { behavior: "deny", message: protectedStateDeny("tasks.json") }, agent);
    const up = path.join(project, "src", "..", ".xenomoon", "settings.json");
    const settings = await gate("Write", { file_path: up }, agent);
    assert.deepEqual(settings, { behavior: "deny", message: protectedStateDeny("settings.json") });
  }
  const queue = path.join(project, ".xenomoon", "debrief-queue.md");
  assert.equal(await gate("Edit", { file_path: queue }, "main"), null);
  assert.equal(await gate("Edit", { file_path: queue }, "developer"), null);
  assert.equal(await gate("Read", { file_path: ".xenomoon/tasks.json" }, "developer"), null);
});

// #222: owner-rules.json is not readable by any agent; tasks.json and a normal search still are.
test("a Read or .xenomoon Grep of owner-rules.json is denied for every agent; tasks.json and a project Grep pass", async () => {
  const { PROTECTED_READ_DENY } = await import("../../lib/project-paths.js");
  /** @param {string} toolName @param {Record<string, unknown>} input @param {string} agent */
  const gate = (toolName, input, agent) =>
    preToolGate({ session: {}, waitFor: async () => ({ allow: false }), log: () => {}, toolName, input, agent }); // prettier-ignore
  const denied = { behavior: "deny", message: PROTECTED_READ_DENY };
  for (const agent of ["main", "developer"]) {
    assert.deepEqual(
      await gate("Read", { file_path: ".xenomoon/owner-rules.json" }, agent),
      denied,
    );
    const up = path.join(project, "src", "..", ".XENOMOON", "Owner-Rules.json");
    assert.deepEqual(await gate("Read", { file_path: up }, agent), denied, agent);
    assert.deepEqual(await gate("Grep", { pattern: "x", path: ".xenomoon" }, agent), denied);
  }
  assert.equal(await gate("Read", { file_path: ".xenomoon/tasks.json" }, "developer"), null);
  assert.equal(await gate("Grep", { pattern: "x", path: project }, "developer"), null);
  assert.equal(await gate("Grep", { pattern: "x" }, "developer"), null);
});

test("a child-bound session's edit of the workspace root's tasks.json is denied", async () => {
  const { protectedStateDeny } = await import("../../lib/project-paths.js");
  mkdirSync(path.join(wsRoot, ".xenomoon"), { recursive: true });
  const repos = [{ name: "app", path: "app", remote: "git@github.com:octo/app.git" }];
  writeFileSync(path.join(wsRoot, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  try {
    const res = await preToolGate({
      session: {},
      waitFor: async () => ({ allow: false }),
      log: () => {},
      toolName: "Write",
      input: { file_path: path.join(wsRoot, ".xenomoon", "tasks.json") },
      agent: "developer",
    });
    assert.deepEqual(res, { behavior: "deny", message: protectedStateDeny("tasks.json") });
  } finally {
    rmSync(path.join(wsRoot, ".xenomoon"), { recursive: true, force: true });
  }
});

// #138 row 6: the main-loop gates test each reader segment, never the raw command string.
/** The gate for one main-loop Bash command; every question a human would see is collected.
 * @param {string} command */
async function mainGate(command) {
  /** @type {string[]} */ const asked = [];
  const res = await preToolGate({
    session: { autonomousActive: false },
    waitFor: async (_k, o) => (
      asked.push(typeof o?.reason === "string" ? o.reason : ""),
      { allow: true }
    ),
    log: () => {},
    toolName: "Bash",
    input: { command },
    agent: "main",
  });
  return { res, asked };
}
const TREE_DENY = "Mutating git is refused for the main session";

test("the web twin names one next step: rename and force push → the pass card, push → publish (#239)", async () => {
  /** @param {string} cmd */
  const msg = async (cmd) => {
    const { res } = await mainGate(cmd);
    return res?.behavior === "deny" ? res.message : "";
  };
  for (const cmd of ["git branch -m a b", "git push --force origin x"]) {
    const m = await msg(cmd);
    assert.match(m, /mcp__ui__pass/, cmd);
    assert.doesNotMatch(m, /mcp__ui__publish|issuekit/, cmd);
  }
  const push = await msg("git push origin x");
  assert.match(push, /mcp__ui__publish/);
  assert.doesNotMatch(push, /mcp__ui__pass/);
});

test("a main-loop git add is not denied: staging comes before issuekit commit", async () => {
  const { res } = await mainGate("git add a b");
  assert.ok(res?.behavior !== "deny", JSON.stringify(res));
});

test("a main-loop typed git add && git commit is denied as working-tree git", async () => {
  const { res } = await mainGate("git add a && git commit -m x");
  assert.equal(res?.behavior, "deny");
  assert.ok(res?.behavior === "deny" && res.message.startsWith(TREE_DENY), JSON.stringify(res));
});

test("a main-loop issuekit commit with `; git reset` or `; npm test` in its message is not denied by the tree or build gate", async () => {
  for (const msg of ["x; git reset", "x; npm test"]) {
    const { res } = await mainGate(`issuekit commit 5 -m "${msg}"`);
    const text = res?.behavior === "deny" ? res.message : "";
    assert.doesNotMatch(text, /Mutating git is refused|Build\/test gates are denied/, msg);
  }
});

test("a main-loop issuekit commit with a quoted git push draws no push denial or question", async () => {
  const { res, asked } = await mainGate('issuekit commit 5 -m "fix; git push later"');
  assert.notEqual(res?.behavior, "deny", JSON.stringify(res));
  assert.deepEqual(asked, []);
  const real = await mainGate("git push origin main");
  assert.ok(real.res?.behavior === "deny" || real.asked.length > 0, "a real push is still gated");
});

// #273: the go-live procedure is one command: the hub's gate adds no card or refusal of its own (the
// owner's one yes is the ordinary approval of that command); a pull after the merge names cleanup.
test("a go-live script with its parameters draws no hub card or denial; a main-loop pull names issuekit cleanup --apply (#273)", async () => {
  for (const cmd of [
    "./scripts/go-live.sh --repos x,y --dry-run",
    "bash scripts/go-live.sh --repos x,y",
  ]) {
    const { res, asked } = await mainGate(cmd);
    assert.notEqual(res?.behavior, "deny", `${cmd}: ${JSON.stringify(res)}`);
    assert.deepEqual(asked, [], cmd);
  }
  const { res } = await mainGate("git pull --ff-only");
  assert.ok(res?.behavior === "deny" && res.message.startsWith(TREE_DENY), JSON.stringify(res));
  assert.match(res.message, /issuekit cleanup --apply/);
  assert.doesNotMatch(res.message, /developer agent|mcp__ui__pass/);
});

// #76: any agent of the session may call the library tool with no prompt; its name is stamped as
// `_by` over whatever the model sent.
test("the library tool is auto-allowed for any agent, with the caller stamped as _by", () => {
  for (const agent of ["main", "developer", "xenomoon:product-owner"]) {
    assert.deepEqual(uiControlAllow(LIBRARY_TOOL, { action: "new", _by: "forged" }, agent), {
      behavior: "allow",
      updatedInput: { action: "new", _by: agent },
    });
  }
});
