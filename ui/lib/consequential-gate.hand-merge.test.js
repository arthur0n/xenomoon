// #159: inside a project-server session (XENOMOON_PROJECT_SESSION=1) the hook refuses a project PR
// merge typed by hand whatever policy.merge says; a terminal session keeps today's answer.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { HAND_MERGE_DENY, MERGE_ASK, SUBAGENT_MERGE_DENY } from "./consequential.js";

const GATE = fileURLToPath(new URL("../../plugin/hooks/consequential-gate.mjs", import.meta.url));
const FRAMEWORK = fileURLToPath(new URL("../..", import.meta.url));
const tmp = mkdtempSync(path.join(os.tmpdir(), "xm-hand-merge-"));
/** A project folder whose policy.merge is `mode`. @param {"allow" | "ask"} mode */
const projectWith = (mode) => {
  const dir = path.join(tmp, mode);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ policy: { merge: mode } })); // prettier-ignore
  return dir;
};
const ALLOW = projectWith("allow");
const ASK = projectWith("ask");
after(() => {
  rmSync(tmp, { recursive: true, force: true });
});

/** Every merge shape `projectPrMergeIn` counts. */
const MERGES = [
  "gh pr merge 12",
  "issuekit pr merge 12 --when-green",
  "gh api -X PUT repos/acme/app/pulls/12/merge",
];

/** The hook's stdout for one call, parsed ("" → null).
 * @param {string} command @param {string} cwd @param {{ session: boolean, agent?: string }} o
 * @returns {Promise<unknown>} */
function gate(command, cwd, { session, agent }) {
  const env = { ...process.env };
  delete env.XENOMOON_PROJECT_SESSION;
  if (session) env.XENOMOON_PROJECT_SESSION = "1";
  const payload = { tool_name: "Bash", tool_input: { command }, cwd, ...(agent ? { agent_id: agent } : {}) }; // prettier-ignore
  return new Promise((resolve, reject) => {
    const child = spawn("node", [GATE], { env, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (d) => (out += String(d)));
    child.stderr.on("data", (d) => (err += String(d)));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error(`exit ${code}: ${err}`));
      else resolve(out ? JSON.parse(out) : null);
    });
    child.stdin.end(JSON.stringify(payload));
  });
}

/** @param {"ask" | "deny"} decision @param {string} reason */
const said = (decision, reason) => ({
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: decision, permissionDecisionReason: reason }, // prettier-ignore
});

test("server session, merge allow: every project merge shape is refused with the publish text", async () => {
  const got = await Promise.all(MERGES.map((c) => gate(c, ALLOW, { session: true })));
  for (const [i, g] of got.entries()) assert.deepEqual(g, said("deny", HAND_MERGE_DENY), MERGES[i]);
});

test("server session, merge ask: refused, not asked", async () => {
  const got = await Promise.all(MERGES.map((c) => gate(c, ASK, { session: true })));
  for (const [i, g] of got.entries()) assert.deepEqual(g, said("deny", HAND_MERGE_DENY), MERGES[i]);
});

test("terminal, merge allow: silent as before", async () => {
  const got = await Promise.all(MERGES.map((c) => gate(c, ALLOW, { session: false })));
  for (const [i, g] of got.entries()) assert.equal(g, null, MERGES[i]);
});

test("terminal, merge ask: the same answer as before (a `gh api` merge was never a merge fact)", async () => {
  const got = await Promise.all(MERGES.map((c) => gate(c, ASK, { session: false })));
  assert.deepEqual(got, [said("ask", MERGE_ASK), said("ask", MERGE_ASK), null]);
});

test("server session: issuekit promote and the framework's own door are not refused by the rule", async () => {
  const [promoteAllow, promoteAsk, framework] = await Promise.all([
    gate("issuekit promote 12", ALLOW, { session: true }),
    gate("issuekit promote 12", ASK, { session: true }),
    gate("issuekit pr merge 12", FRAMEWORK, { session: true }),
  ]);
  assert.equal(promoteAllow, null);
  assert.deepEqual(promoteAsk, said("ask", MERGE_ASK));
  const out = /** @type {{ hookSpecificOutput?: { permissionDecision?: string } } | null} */ (
    framework
  );
  assert.notEqual(out?.hookSpecificOutput?.permissionDecision, "deny");
  assert.notDeepEqual(framework, said("deny", HAND_MERGE_DENY));
});

test("server session, sub-agent: keeps the worker refusal it has today", async () => {
  const got = await Promise.all(MERGES.map((c) => gate(c, ALLOW, { session: true, agent: "a1" })));
  for (const [i, g] of got.entries())
    assert.deepEqual(g, said("deny", SUBAGENT_MERGE_DENY), MERGES[i]);
});
