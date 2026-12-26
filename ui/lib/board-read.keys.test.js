// #265 slice 3: the package gates' board reads find a flow by its repo key (`x#1`) and by a bare
// number as before; two flows with number 1 from two repos stay apart.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { approvedBuildFlow, stepFlow } from "./board-read.js";

const dir = mkdtempSync(path.join(tmpdir(), "xm-board-keys-"));
after(() => {
  rmSync(dir, { recursive: true, force: true });
});
/** @param {string} issue @param {string} at */
const flow = (issue, at) => ({
  id: `flow-${issue}`,
  kind: "flow",
  title: `${issue} · x`,
  status: "todo",
  flow: { issue, at, design: { lines: { external: `ext ${issue}` }, slices: [], approvedAt: "2026-12-16T00:00:00Z" } }, // prettier-ignore
});
mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
writeFileSync(path.join(dir, ".xenomoon", "tasks.json"), JSON.stringify([flow("x#1", "build"), flow("y#1", "fix"), flow("2", "build")])); // prettier-ignore

test("a repo key finds its own flow", () => {
  assert.equal(approvedBuildFlow(dir, "x#1")?.external, "ext x#1");
  assert.equal(stepFlow(dir, "y#1")?.at, "fix");
  assert.equal(approvedBuildFlow(dir, "y#1"), null, "y#1 is at Fix");
  assert.equal(stepFlow(dir, "z#1"), null);
});

test("a bare number reads as before", () => {
  assert.equal(approvedBuildFlow(dir, "2")?.external, "ext 2");
  assert.equal(stepFlow(dir, 2)?.at, "build");
  assert.equal(approvedBuildFlow(dir, "1"), null, "a bare 1 is not x#1");
});
