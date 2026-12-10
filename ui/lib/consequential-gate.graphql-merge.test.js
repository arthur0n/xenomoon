// #159 fix round 1, F1: a `gh api graphql` merge (mergePullRequest, enablePullRequestAutoMerge)
// names a node id, not a repo, so in a project session it counts as a project merge and is
// refused like a typed `gh pr merge`; a terminal session keeps today's answer.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { HAND_MERGE_DENY, handMergeIn } from "./consequential.js";

const GATE = fileURLToPath(new URL("../../plugin/hooks/consequential-gate.mjs", import.meta.url));
const FRAMEWORK = fileURLToPath(new URL("../..", import.meta.url));
const tmp = mkdtempSync(path.join(os.tmpdir(), "xm-graphql-merge-"));
const PROJECT = path.join(tmp, "project");
mkdirSync(path.join(PROJECT, ".xenomoon"), { recursive: true });
writeFileSync(path.join(PROJECT, ".xenomoon", "settings.json"), JSON.stringify({ policy: { merge: "allow" } })); // prettier-ignore
after(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const GRAPHQL = [
  `gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: "PR_kw1"}) { clientMutationId } }'`,
  `gh api graphql -F id=PR_kw1 -f query='mutation($id: ID!) { enablePullRequestAutoMerge(input: {pullRequestId: $id}) { clientMutationId } }'`,
];
const AUTO = "gh pr merge --auto --squash 12";

/** The hook's stdout for one call, parsed ("" → null). @param {string} command @param {boolean} session */
function gate(command, session) {
  const env = { ...process.env };
  delete env.XENOMOON_PROJECT_SESSION;
  if (session) env.XENOMOON_PROJECT_SESSION = "1";
  const payload = { tool_name: "Bash", tool_input: { command }, cwd: PROJECT };
  return new Promise((resolve, reject) => {
    const child = spawn("node", [GATE], { env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += String(d)));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error(`exit ${String(code)}`));
      else resolve(out ? JSON.parse(out) : null);
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

const DENY = { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: HAND_MERGE_DENY } }; // prettier-ignore
const same = (/** @type {string} */ p) => p;

test("handMergeIn: a GraphQL merge by node id counts as the project's; one naming the framework does not", () => {
  for (const c of [...GRAPHQL, AUTO])
    assert.equal(
      handMergeIn(c, PROJECT, FRAMEWORK, () => "acme/fw", same),
      true,
      c,
    );
  const named = `${GRAPHQL[0] ?? ""} # acme/fw`;
  assert.equal(
    handMergeIn(named, PROJECT, FRAMEWORK, () => "acme/fw", same),
    false,
  );
  assert.equal(
    handMergeIn(GRAPHQL[0] ?? "", FRAMEWORK, FRAMEWORK, () => null, same),
    false,
  );
  const query = `gh api graphql -f query='{ viewer { login } }'`;
  assert.equal(
    handMergeIn(query, PROJECT, FRAMEWORK, () => null, same),
    false,
  );
});

test("hook, server session: a GraphQL merge and `gh pr merge --auto` are refused with the publish text", async () => {
  const got = await Promise.all([...GRAPHQL, AUTO].map((c) => gate(c, true)));
  for (const g of got) assert.deepEqual(g, DENY);
});

test("hook, terminal: a GraphQL merge gets the same answer as before (silent)", async () => {
  const got = await Promise.all(GRAPHQL.map((c) => gate(c, false)));
  assert.deepEqual(got, [null, null]);
});
