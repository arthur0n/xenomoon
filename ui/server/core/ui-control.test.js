// classifyConsequential gives a framework merge the hook's answer (#99): denied whatever policy.merge
// says, while a merge in the project is classified by mergeDecision as before.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// config.js resolves PROJECT_DIR at import: point it at a throwaway project first.
const project = mkdtempSync(path.join(tmpdir(), "xm-uicontrol-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { classifyConsequential, preToolGate } = await import("./ui-control.js");
const { FRAMEWORK_DIR, ISSUEKIT, getActionPolicy } = await import("./config.js");
const { FRAMEWORK_MERGE_DENY, mergeDecision, rawIssueWriteDeny } =
  await import("../../lib/consequential.js");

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

test("a PR merge in the project is classified by mergeDecision as before", () => {
  for (const merge of /** @type {const} */ (["allow", "ask"])) {
    const policy = { ...getActionPolicy(), merge };
    const r = classifyConsequential("gh pr merge 12", policy, "main");
    const d = mergeDecision("main", false, merge);
    assert.deepEqual(r.denials, []);
    assert.deepEqual(r.questions, d.verdict === "ask" ? [d.message] : []);
  }
});
