// #151 C1: the "How far" line is enforced at the ACTUAL push, on both surfaces — the permission
// layer (classifyConsequential) and the PreToolUse hook (consequential-gate.mjs). A real repo
// whose work branch carries a commit citing #42, and a stand-in `gh` that serves #42's body:
// at stop "commit" the direct `git push` is denied, the same fixture at stop "push" is allowed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { root, project, PUSH, CD_PUSH, decide } from "./push-fixture-test-support.js";

const { classifyConsequential } = await import("./ui-control.js");
const { getActionPolicy } = await import("./config.js");
const { PUSH_AGENT, HOW_FAR_PUSH_DENY, HOW_FAR_UNREADABLE_ASK } = await import("../../lib/consequential.js"); // prettier-ignore

test("permission layer: a direct push of a branch citing #42 is denied at How far commit, allowed at push", () => {
  process.env.FAKE_HOW_FAR = "commit";
  const refused = classifyConsequential(PUSH, getActionPolicy(), PUSH_AGENT);
  assert.equal(refused.denials.length, 1);
  assert.ok(refused.denials[0]?.startsWith(HOW_FAR_PUSH_DENY));
  assert.match(refused.denials[0] ?? "", /Issue #42 has "How far: commit"/);
  process.env.FAKE_HOW_FAR = "push";
  assert.deepEqual(classifyConsequential(PUSH, getActionPolicy(), PUSH_AGENT), { denials: [], questions: [], kinds: [] }); // prettier-ignore
});

const GATE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "plugin", "hooks", "consequential-gate.mjs"); // prettier-ignore
/** The hook's decision on `command` from a sub-agent, or null (no output: allowed).
 * @param {string} howFar @param {string} [command] @param {string} [ghFail] */
const hook = (howFar, command = PUSH, ghFail = "", cwd = project) => {
  const input = JSON.stringify({ tool_input: { command }, cwd, agent_id: "w-1" });
  const env = { ...process.env, FAKE_HOW_FAR: howFar, FAKE_GH_FAIL: ghFail };
  const r = spawnSync("node", [GATE], { input, env, encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout === "") return null;
  return /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
    parseJSON(r.stdout)
  ).hookSpecificOutput;
};

test("hook: a direct push of a branch citing #42 is denied at How far commit, allowed at push", () => {
  const refused = hook("commit");
  assert.equal(refused?.permissionDecision, "deny");
  assert.match(refused?.permissionDecisionReason ?? "", /Issue #42 has "How far: commit"/);
  assert.equal(hook("push"), null);
});

// #151 T1: a contract that cannot be read asks, never allows; the readable fixture still allows.
test("permission layer: an unreadable issue asks, and a refspec push asks under policy allow", () => {
  const allow = { ...getActionPolicy(), push: /** @type {const} */ ("allow") };
  process.env.FAKE_HOW_FAR = "push";
  process.env.FAKE_GH_FAIL = "1";
  const unread = classifyConsequential(PUSH, getActionPolicy(), PUSH_AGENT);
  process.env.FAKE_GH_FAIL = "";
  assert.deepEqual(unread.kinds, ["push"]);
  assert.ok(unread.questions[0]?.startsWith(HOW_FAR_UNREADABLE_ASK));
  assert.match(unread.questions[0] ?? "", /issue #42 could not be read/);
  const refspec = classifyConsequential("git push origin fix/42-x:fix/42-x", allow, PUSH_AGENT);
  assert.match(refspec.questions[0] ?? "", /not the routine `git push <remote> <branch>` shape/);
  assert.deepEqual(classifyConsequential(PUSH, allow, PUSH_AGENT), { denials: [], questions: [], kinds: [] }); // prettier-ignore
});

test("hook: an unreadable issue asks, naming it; the same push readable at push is allowed", () => {
  const asked = hook("push", PUSH, "1");
  assert.equal(asked?.permissionDecision, "ask");
  assert.match(asked?.permissionDecisionReason ?? "", /issue #42 could not be read/);
  assert.equal(hook("push"), null);
});

// #158 row 1: `cd <worktree of the project> && rtk git push -u origin <branch>` is the routine shape
// on both surfaces: the target is named (no deploy ask) and the How-far check reads the cd folder.
test("cd push into a worktree of the project: denied at How far commit, allowed at push, on both surfaces", () => {
  process.env.FAKE_HOW_FAR = "commit";
  assert.match(classifyConsequential(CD_PUSH, getActionPolicy(), PUSH_AGENT).denials[0] ?? "", /Issue #42 has "How far: commit"/); // prettier-ignore
  assert.match(hook("commit", CD_PUSH)?.permissionDecisionReason ?? "", /Issue #42 has "How far: commit"/); // prettier-ignore
  process.env.FAKE_HOW_FAR = "push";
  assert.deepEqual(classifyConsequential(CD_PUSH, getActionPolicy(), PUSH_AGENT), { denials: [], questions: [], kinds: [] }); // prettier-ignore
  assert.equal(hook("push", CD_PUSH), null);
});

test("cd push into a folder of another repository asks the deploy question on both surfaces", () => {
  process.env.FAKE_HOW_FAR = "push";
  const cmd = `cd ${path.join(root, "other")} && git push origin fix/42-x`;
  assert.deepEqual(classifyConsequential(cmd, getActionPolicy(), PUSH_AGENT).kinds, ["push"]);
  assert.equal(hook("push", cmd)?.permissionDecision, "ask");
});

// #158 review: an independent repository nested in the project folder is not a checkout of the
// project, on either surface, even when the session runs inside it: the hook checks the resolved
// project folder (as the server does), not the session's folder.
test("cd push into a nested independent repository, run from inside it, asks on both surfaces", () => {
  process.env.FAKE_HOW_FAR = "push";
  const nested = path.join(project, "nested");
  const g = (/** @type {string[]} */ args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-C", nested, ...args]); // prettier-ignore
  assert.equal(spawnSync("git", ["init", "-b", "fix/42-x", nested]).status, 0);
  assert.equal(g(["commit", "--allow-empty", "-m", "wip"]).status, 0);
  const cmd = `cd ${nested} && git push origin fix/42-x`;
  assert.deepEqual(classifyConsequential(cmd, getActionPolicy(), PUSH_AGENT).kinds, ["push"]);
  assert.equal(hook("push", cmd, "", nested)?.permissionDecision, "ask");
});

// #158 review: a push of a branch that cannot be read is unreadable (asks), never HEAD's range.
test("permission layer: a push of a branch with no local ref asks, naming the failed read", () => {
  process.env.FAKE_HOW_FAR = "push";
  const c = classifyConsequential("git push origin fix/42-none", getActionPolicy(), PUSH_AGENT);
  assert.deepEqual(c.kinds, ["push"]);
  assert.match(
    c.questions[0] ?? "",
    /a git or gh read failed: the branch fix\/42-none could not be read/,
  );
});

// #158 row 2: the push lane's routine push, through the whole approver, opens no card.
test("makeCanUseTool: the push lane's routine cd push is allowed with no card", async () => {
  process.env.FAKE_HOW_FAR = "push";
  const { behavior, cards } = await decide("Bash", { command: CD_PUSH }, PUSH_AGENT);
  assert.equal(behavior, "allow");
  assert.deepEqual(cards, []);
});
