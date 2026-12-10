// #76: the tasks op "flow" refuses Build → Review while a stored client decision to keep is not
// in the issue's worktree, and lets it pass once landed. GAME_DIR is a temp git repo with a real
// linked worktree `<repo>-7`, set before the dynamic import.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-store-land-")));
const scratch = path.join(root, "proj");
mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
execFileSync("git", ["-C", scratch, "init", "-q", "-b", "main"]);
execFileSync("git", ["-C", scratch, "worktree", "add", "-q", "--orphan", "-b", "change/x-7", path.join(root, "proj-7")]); // prettier-ignore
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { landClient } = await import("../library/land.js");
const { changeDirFor } = await import("../library/change-folder.js");

const NOW = "2026-12-10T10:00:00.000Z";
const KEEP = [{ sentence: "Records are one file each", why: "A diff names it.", audience: "client" }]; // prettier-ignore

test("Build → Review is refused until the stored client decision is landed, then it passes", () => {
  const flow = { issue: "7", at: "build", triage: 0, fix: 0, design: { keep: KEEP } };
  const task = { id: "t1", title: "#7 · Build", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([task]));
  const op = { op: "flow", issue: 7, to: "review" };
  const refused = store.applyTaskOp(op, NOW);
  assert.match(String(refused.error), /Run the library tool with action land for issue 7 first: 1 stored record\(s\) \(decisions to keep, held records\) are not in the change folder\./); // prettier-ignore
  const landed = landClient("7", { readTasks: store.readTasks, changeDirFor: (n) => changeDirFor(scratch, n) }); // prettier-ignore
  assert.ok("text" in landed && landed.wrote === path.join(root, "proj-7"), JSON.stringify(landed));
  const moved = store.applyTaskOp(op, NOW);
  assert.equal(moved.error, undefined, moved.error);
  assert.equal(store.readTasks()[0]?.flow?.at, "review");
});

test("a rule held through the library tool on a flow with no worktree blocks Build → Review", async () => {
  const { makeLibraryTool } = await import("../../mcp-tools/library-tool.js");
  const flow = { issue: "9", at: "build", triage: 0, fix: 0 };
  const task = { id: "t9", title: "#9 · Build", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([task]));
  /** @type {unknown[]} */
  const sent = [];
  const t = makeLibraryTool({ projectDir: scratch, changeDirFor: (n) => changeDirFor(scratch, n), readTasks: store.readTasks, writeFlow: store.writeFlowRecord, broadcast: (l) => sent.push(l) }); // prettier-ignore
  const rule = { action: "new", audience: "client", issue: 9, kind: "business-rules", slug: "refund-30", description: "Refunds within 30 days.", why: "The owner said so." }; // prettier-ignore
  const r = /** @type {{ content: { text: string }[] }} */ (await t.handler(/** @type {any} */ (rule), {})); // prettier-ignore
  assert.match(String(r.content[0]?.text), /^Held on issue 9:/);
  assert.equal(store.readTasks()[0]?.flow?.held?.[0]?.slug, "refund-30");
  assert.equal(sent.length, 1);
  const refused = store.applyTaskOp({ op: "flow", issue: 9, to: "review" }, NOW);
  assert.match(String(refused.error), /issue 9 first: 1 stored record\(s\)/);
});
