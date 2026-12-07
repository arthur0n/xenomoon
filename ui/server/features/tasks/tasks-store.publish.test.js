// #131: the tasks op "flow" checks Publish → Waiting for the proof through publish-check.js with the
// readers the store is given (gh, git, the way, the repo, the config injected; no network). GAME_DIR
// is a temp dir set before the dynamic import, so the board file never touches a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-store-publish-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");

const NOW = "2026-12-07T10:00:00.000Z";

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  // An old flow (no v) at Publish: the check runs for it too.
  const flow = { issue: "131", at: "publish", triage: 0, fix: 0 };
  const task = { id: "t1", title: "#131 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([task]));
});

/** Readers for a pr-into-main project, How far merged, with one PR citing #131 in `state`.
 * @param {"OPEN" | "MERGED"} state @param {string[][]} calls */
const readers = (state, calls) => ({
  /** @param {string[]} args */
  gh: (args) => {
    calls.push(args);
    if (args[0] === "issue") return JSON.stringify({ body: "How far: merged" });
    if (args[0] === "pr") {
      const mergeCommit = state === "MERGED" ? { oid: "m".repeat(40) } : null;
      return JSON.stringify([{ number: 7, title: "fix (#131)", body: "", state, baseRefName: "main", headRefName: "fix/131", headRefOid: "h".repeat(40), mergeCommit }]); // prettier-ignore
    }
    throw new Error(`unexpected gh ${args.join(" ")}`);
  },
  git: () => "",
  ways: () => /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" }),
  repo: () => "o/r",
  config: () => null,
});

test("store: op flow refuses Publish → Waiting for the proof while the PR is open, then moves once merged", () => {
  /** @type {string[][]} */ const calls = [];
  const op = { op: "flow", issue: 131, to: "waiting-proof", _by: "main" };
  const refused = store.applyTaskOp(op, NOW, {}, readers("OPEN", calls));
  assert.match(
    refused.error ?? "",
    /^op "flow" refused: the move Publish → Waiting for the proof is refused for #131: .*not merged/,
  );
  assert.equal(store.readTasks()[0]?.flow?.at, "publish"); // not written
  assert.ok(calls.length > 0, "the check read gh");
  const moved = store.applyTaskOp(op, NOW, {}, readers("MERGED", calls));
  assert.equal(moved.error, undefined);
  assert.equal(store.readTasks()[0]?.flow?.at, "waiting-proof");
});

test("store: another op flow move reads no gh", () => {
  /** @type {string[][]} */ const calls = [];
  const op = { op: "flow", issue: 131, to: "ready-not-published", _by: "main" };
  const r = store.applyTaskOp(op, NOW, {}, readers("OPEN", calls));
  assert.equal(r.error, undefined);
  assert.deepEqual(calls, []);
});
