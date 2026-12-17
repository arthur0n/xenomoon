// #189: a review-main refusal hangs on the develop → main pull request, not on the issue tree's head,
// so it is never "Nothing changed": the next publish call on the same tree head runs the chain again.
// A head still moving asks the session to call again; a declined head does not (no loop by itself).
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-publish-main-retry-"));
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { PART_ORDER } = await import("../features/tasks/publish-chain.js");
const { makePublishTool } = await import("./publish-tool.js");

/** @typedef {import("../features/tasks/publish-chain.js").PartResult} PartResult */
const NOW = "2026-12-16T10:00:00.000Z";
const HEAD = "a".repeat(40);
const dir = path.join(scratch, ".xenomoon");
const DEVELOP = /** @type {const} */ ({ way: "pr-into-develop", main: "main", develop: "develop", goLive: "none" }); // prettier-ignore

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "159", at: "publish", triage: 0, fix: 0 };
  const task = { id: "t1", title: "#159 · Publish", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }; // prettier-ignore
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify([task]));
});
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** One publish call over fake parts on the same tree head; `review-main` answers `main`.
 * @param {PartResult} main */
async function call(main) {
  /** @type {string[]} */ const ran = [];
  const parts = Object.fromEntries(
    PART_ORDER.map((name) => [name, { name, run: () => (ran.push(name), name === "review-main" ? main : { ok: /** @type {const} */ (true) }) }]), // prettier-ignore
  );
  const t = makePublishTool(() => {}, {
    projectDir: scratch,
    locate: () => ({ worktree: "/w/159", branch: "fix/159", head: HEAD, main: "/w/main" }),
    readWays: () => DEVELOP,
    readHowFar: () => /** @type {import("../cli/how-far.js").HowFar} */ ("merged-main"),
    parts,
    now: () => NOW,
  });
  const r = await t.handler({ issue: 159, retry: undefined }, {});
  return { ran, text: /** @type {{ content: { text: string }[] }} */ (r).content[0]?.text ?? "" };
}

const blockedCode = () => store.readTasks()[0]?.flow?.blocked?.code;

test("review-main-head-moving: the next call on the same tree head runs the chain again; the session is told to call again", async () => {
  const moving = {
    blocked: "review-main-head-moving",
    text: "The head of pull request #9 changed",
  };
  const first = await call(moving);
  assert.equal(blockedCode(), "review-main-head-moving");
  assert.match(first.text, /Call publish again when you are ready; the owner's retry is not needed\./); // prettier-ignore
  const second = await call(moving);
  assert.doesNotMatch(second.text, /^Nothing changed/);
  assert.ok(second.ran.includes("review-main"), second.ran.join(","));
});

test("review-main-declined: after develop got a new head the next call runs the chain again; the session is not told to call again", async () => {
  const declined = { blocked: "review-main-declined", text: "The owner declined the merge of aaaaaaaaaaaa" }; // prettier-ignore
  const first = await call(declined);
  assert.equal(blockedCode(), "review-main-declined");
  assert.match(first.text, /Do not retry/);
  assert.doesNotMatch(first.text, /Call publish again/);
  const second = await call({ ok: true });
  assert.doesNotMatch(second.text, /^Nothing changed/);
  assert.ok(second.ran.includes("review-main"), second.ran.join(","));
});

for (const code of ["review-main-unread", "review-main-fetch-refused"]) {
  test(`${code}: not cached against the tree head; the next call reads the pull request again`, async () => {
    await call({ blocked: code, text: "gh could not read it" });
    assert.equal(blockedCode(), code);
    const second = await call({ blocked: code, text: "gh could not read it" });
    assert.ok(second.ran.includes("review-main"), second.ran.join(","));
  });
}
