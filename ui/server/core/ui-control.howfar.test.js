// #151 C1: the "How far" line is enforced at the ACTUAL push, on both surfaces — the permission
// layer (classifyConsequential) and the PreToolUse hook (consequential-gate.mjs). A real repo
// whose work branch carries a commit citing #42, and a stand-in `gh` that serves #42's body:
// at stop "commit" the direct `git push` is denied, the same fixture at stop "push" is allowed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";

const root = mkdtempSync(path.join(tmpdir(), "xm-howfar-push-"));
const project = path.join(root, "app");
const bin = path.join(root, "bin");
mkdirSync(path.join(project, ".xenomoon"), { recursive: true });
mkdirSync(bin);
// config.js resolves PROJECT_DIR at import: point it at the fixture first.
process.env.GAME_DIR = project;
after(() => {
  rmSync(root, { recursive: true, force: true });
});

/** @param {string[]} args @param {string} [cwd] */
const git = (args, cwd = project) => {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { cwd, encoding: "utf8" }); // prettier-ignore
  assert.equal(r.status, 0, r.stderr);
};
git(["init", "--bare", "-b", "main", path.join(root, "origin.git")], root);
git(["init", "-b", "main"]);
writeFileSync(path.join(project, ".issuekit.json"), JSON.stringify({ repo: "o/r" }));
writeFileSync(
  path.join(project, ".xenomoon", "settings.json"),
  JSON.stringify({ waysOfWorking: { way: "pr-into-main", main: "main", goLive: "none" } }),
);
git(["commit", "--allow-empty", "-m", "base"]);
git(["remote", "add", "origin", path.join(root, "origin.git")]);
git(["push", "origin", "main"]);
git(["checkout", "-b", "fix/42-x"]);
git(["commit", "--allow-empty", "-m", "wip"]);
git(["push", "origin", "fix/42-x"]);
git(["commit", "--allow-empty", "-m", "fix: thing (#42)"]);
// HEAD is elsewhere: the range read is the pushed branch's, never HEAD's.
git(["checkout", "main"]);

// The stand-in gh: `issue view 42` answers with a body whose How far line is $FAKE_HOW_FAR.
writeFileSync(
  path.join(bin, "gh"),
  '#!/bin/sh\n[ -n "$FAKE_GH_FAIL" ] && exit 1\nif [ "$1 $2 $3" = "issue view 42" ]; then\n' +
    '  printf \'{"labels":[],"comments":[],"body":"How far: %s"}\' "$FAKE_HOW_FAR"; exit 0\nfi\nexit 1\n',
);
chmodSync(path.join(bin, "gh"), 0o755);
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ""}`;

const PUSH = "git push origin fix/42-x";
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
const hook = (howFar, command = PUSH, ghFail = "") => {
  const input = JSON.stringify({ tool_input: { command }, cwd: project, agent_id: "w-1" });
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
