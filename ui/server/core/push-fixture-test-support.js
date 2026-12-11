// Test support (#151, #158): one throwaway project for the push tests, set up on import, before the
// test imports config.js (which resolves PROJECT_DIR at import). A real repo with a bare origin, the
// work branch `fix/42-x` carrying a commit citing #42 (HEAD on main), a worktree of it, a folder of
// another repository, and a stand-in `gh` on PATH whose `issue view 42` body says
// "How far: $FAKE_HOW_FAR" (`FAKE_GH_FAIL` set: every call fails). `decide` runs the whole approver
// on one call with fakes and returns what the owner would have seen.
import { after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

export const root = mkdtempSync(path.join(tmpdir(), "xm-push-fixture-"));
export const project = path.join(root, "app");
const bin = path.join(root, "bin");
mkdirSync(path.join(project, ".xenomoon"), { recursive: true });
mkdirSync(bin);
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
/** A worktree of the project holding the work branch. */
export const WT = path.join(root, "wt");
git(["worktree", "add", WT, "fix/42-x"]);
// The issues repo is read in the pushed folder (untracked in the fixture, so written there too).
writeFileSync(path.join(WT, ".issuekit.json"), JSON.stringify({ repo: "o/r" }));
git(["init", "-b", "main", path.join(root, "other")], root);

writeFileSync(
  path.join(bin, "gh"),
  '#!/bin/sh\n[ -n "$FAKE_GH_FAIL" ] && exit 1\nif [ "$1 $2 $3" = "issue view 42" ]; then\n' +
    '  printf \'{"labels":[],"comments":[],"body":"How far: %s"}\' "$FAKE_HOW_FAR"; exit 0\nfi\nexit 1\n',
);
chmodSync(path.join(bin, "gh"), 0o755);
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ""}`;

/** The direct push of the work branch, and the routine push lane shape from its worktree. */
export const PUSH = "git push origin fix/42-x";
export const CD_PUSH = `cd ${WT} && rtk git push -u origin fix/42-x`;

const { makeCanUseTool, makeCallerQueue } = await import("./session-permissions.js");

/** @typedef {{ behavior: string, cards: Record<string, unknown>[], logged: unknown[] }} Decision */

/**
 * The approver's decision on one call from `agent` (absent: the main session), every card it
 * opened (the message payload, answered `allow`: "deny" by default) and the policies it logged.
 * @param {string} toolName @param {Record<string, unknown>} input @param {string} [agent]
 * @param {string} [policy] the session policy, "ask" by default @param {boolean} [allow]
 * @returns {Promise<Decision>}
 */
export async function decide(toolName, input, agent, policy = "ask", allow = false) {
  /** @type {Record<string, unknown>[]} */ const cards = [];
  /** @type {unknown[]} */ const logged = [];
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy, autonomousActive: false }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (
      async (/** @type {string} */ kind, /** @type {Record<string, unknown>} */ payload) => {
        cards.push({ kind, ...payload });
        return { allow };
      }
    ),
    log: (_dir, obj) => logged.push(/** @type {{ policy?: unknown }} */ (obj).policy),
    agentByTool: new Map(agent ? [["call-1", agent]] : []),
    callers: makeCallerQueue(),
    pausedNow: () => null,
  });
  const opts = { toolUseID: "call-1", requestId: "r1", signal: new AbortController().signal };
  const r = /** @type {{ behavior: string }} */ (await canUse(toolName, input, opts));
  return { behavior: r.behavior, cards, logged };
}
