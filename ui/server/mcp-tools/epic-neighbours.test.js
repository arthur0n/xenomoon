// The other slices of an issue's epic (#155): the epic is found from the maps' Slices lists, each
// other slice is one line of facts (number, title, state from the board), no epic gives "".
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const TMP = mkdtempSync(path.join(tmpdir(), "xeno-epic-neighbours-"));
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = TMP;
const { epicOf, neighboursBlock, promptContext, sliceOf, sliceState } =
  await import("./epic-neighbours.js");

/** @typedef {import("../../lib/types.js").Task} Task */
/** A flow task of `issue` at `at`, entered from `from`. @param {string} issue @param {string} at
 * @param {string} [from] @returns {Task} */
const flowTask = (issue, at, from) => ({
  id: `t${issue}`,
  title: `#${issue} · x`,
  owner: "agent",
  status: at === "done" ? "done" : "in_progress",
  kind: "flow",
  created: "2026-12-11T00:00:00.000Z",
  flow: { issue, at, triage: 0, fix: 0, ...(from ? { from } : {}) },
});

const MAPS = [
  { ref: "1", title: "Epic: other", slices: ["- [ ] #50 Unrelated"] },
  {
    ref: "2",
    title: "Epic: shop",
    slices: [
      "- [ ] #10 Cart",
      "- [ ] #11 — Login form",
      "- [ ] https://github.com/o/r/issues/12 Checkout",
      "- [ ] #13",
      "- [ ] design/prd/search.md",
      "- [ ] #11 Login form again",
    ],
  },
];

test("sliceOf reads the number and the rest of the line as the title; no reference → null", () => {
  assert.deepEqual(sliceOf("- [ ] #11 — Login form"), { num: "11", title: "Login form" });
  assert.deepEqual(sliceOf("- [x] https://github.com/o/r/issues/012 Checkout"), {
    num: "12",
    title: "Checkout",
  });
  assert.deepEqual(sliceOf("- [ ] #13"), { num: "13", title: "" });
  assert.equal(sliceOf("- [ ] design/prd/search.md"), null);
});

test("epicOf finds the epic from the Slices lists; an issue in none → null", () => {
  assert.equal(epicOf("12", MAPS)?.ref, "2");
  assert.equal(epicOf("99", MAPS), null);
});

test("sliceState: before Publish → planned, not merged; Done and the rest → unknown", () => {
  assert.equal(sliceState("1", [flowTask("1", "build")]), "planned, not merged");
  assert.equal(sliceState("1", [flowTask("1", "ready-not-committed")]), "planned, not merged");
  assert.equal(sliceState("1", [flowTask("1", "waiting-owner", "plan")]), "planned, not merged");
  assert.equal(sliceState("1", [flowTask("1", "done")]), "unknown", "no merge evidence on the board"); // prettier-ignore
  assert.equal(sliceState("1", [flowTask("1", "publish")]), "unknown");
  assert.equal(sliceState("1", [flowTask("1", "waiting-proof")]), "unknown");
  assert.equal(sliceState("1", [flowTask("1", "waiting-owner")]), "unknown", "no `from`");
  assert.equal(sliceState("1", []), "unknown", "no flow task");
  assert.equal(sliceState("1", [flowTask("2", "build")]), "unknown", "another issue's task");
});

test("sliceState: a flow with landing merged → merged, open or Done; without it → as before", () => {
  /** @param {string} at @returns {Task} */
  const landed = (at) => {
    const t = flowTask("1", at);
    return {
      ...t,
      flow: { ...(t.flow ?? { issue: "1", at, triage: 0, fix: 0 }), landing: "merged" },
    };
  };
  for (const at of ["waiting-proof", "proof", "proof-failed", "done"])
    assert.equal(sliceState("1", [landed(at)]), "merged", at);
  assert.equal(sliceState("1", [flowTask("1", "done"), landed("proof")]), "merged", "the open one");
  assert.equal(sliceState("1", [landed("done"), flowTask("1", "build")]), "planned, not merged");
});

test("neighboursBlock: one line per other slice, in map order, the issue itself and repeats left out", () => {
  const tasks = [flowTask("10", "done"), flowTask("11", "design")];
  assert.equal(
    neighboursBlock(12, MAPS, tasks),
    [
      "- #10 · Cart · unknown",
      "- #11 · Login form · planned, not merged",
      "- #13 · (no title in the epic map) · unknown",
    ].join("\n"),
  );
});

test("neighboursBlock: no epic, no other slice, or no issue → empty string", () => {
  assert.equal(neighboursBlock(99, MAPS, []), "");
  assert.equal(neighboursBlock(50, MAPS, []), "");
  assert.equal(neighboursBlock(undefined, MAPS, []), "");
});

test("promptContext reads the epic maps of the local store and the projectSize setting", () => {
  mkdirSync(path.join(TMP, "design", "epics"), { recursive: true });
  writeFileSync(
    path.join(TMP, "design", "epics", "shop.md"),
    "# Epic: shop\n\n## Goal\n\ng\n\n## Slices\n\n- [ ] #3 Cart\n- [ ] #4 Pay\n",
  );
  mkdirSync(path.join(TMP, ".xenomoon"), { recursive: true });
  writeFileSync(
    path.join(TMP, ".xenomoon", "settings.json"),
    JSON.stringify({ projectSize: " small,\n one developer " }),
  );
  const ctx = promptContext(3, { tasks: () => [flowTask("4", "plan")] });
  assert.deepEqual(ctx, {
    neighbours: "- #4 · Pay · planned, not merged",
    projectSize: "small, one developer",
  });
  assert.deepEqual(promptContext(undefined, { tasks: () => [] }).neighbours, "");
});

test("promptContext: a store that fails or times out gives no block and does not throw", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xeno-epic-neighbours-empty-"));
  for (const code of ["ETIMEDOUT", "EGH"]) {
    const maps = () => {
      throw Object.assign(new Error(`gh ${code}`), { code });
    };
    assert.deepEqual(promptContext(3, { maps, tasks: () => [], projectDir: dir }), {
      neighbours: "",
      projectSize: "",
    });
  }
});
