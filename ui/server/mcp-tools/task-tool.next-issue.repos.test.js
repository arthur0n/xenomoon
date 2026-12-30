// #331 in a project of several repos with their own issue lists: a move names only the waiting rows
// of the repo the store resolved for the issue, never those of another repo. A temp workspace of
// repos x and y; no GitHub is read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const WS = realpathSync(testTempDir("xeno-nextissue-repos-"));
const NAMES = ["x", "y"];
const manifest = { version: 1, repos: NAMES.map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })) }; // prettier-ignore
for (const n of NAMES) mkdirSync(path.join(WS, n), { recursive: true });
mkdirSync(path.join(WS, ".xenomoon"));
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify(manifest));
process.env.GAME_DIR = WS;
const { makeTool, textOf, args } = await import("./task-tool-test-support.js");
const { writeTasks } = await import("../features/tasks/tasks-store.js");
const { FLOW_VERSION } = await import("../features/tasks/flow-task.js");

test("a move of y#12, sent as issue 12 with repo y, names the row of y and not the row of x", async () => {
  // y#12 already at Triage: its move reads no GitHub (no placement, no reopen).
  const at = "2026-12-30T10:00:00.000Z";
  const flow = { issue: "y#12", at: "triage", triage: 1, fix: 0, v: FLOW_VERSION };
  writeTasks([{ id: "t1", title: "y#12 · Triage", owner: "agent", status: "in_progress", kind: "flow", created: at, flow }]); // prettier-ignore
  const { t } = makeTool();
  /** @param {Parameters<typeof args>[0]} input */
  const call = async (input) => textOf(await t.handler(args({ _by: "main", ...input }), {}));
  await call({ op: "add", nextIssue: { change: "CLAUDE.md — the x rule", repo: "x" } });
  await call({ op: "add", nextIssue: { change: "CLAUDE.md — the y rule", repo: "y" } });
  const out = await call({ op: "flow", issue: 12, repo: "y", to: "direction" });
  assert.match(out, /- t3 CLAUDE\.md — the y rule/);
  assert.doesNotMatch(out, /the x rule \(/, "another repo's row is not named");
});
