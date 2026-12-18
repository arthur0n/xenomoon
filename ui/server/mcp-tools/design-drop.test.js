// The design tool's op "drop" (#123): who drops is the caller's label, never an input; the drop is
// saved through the flow record and posted once on the issue by a fake poster (never gh); a failed
// post keeps the drop. Handlers are called directly with a caller label, as canUseTool stores it.
// GAME_DIR is a temp dir, never a real project.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-designdrop-"));
process.env.GAME_DIR = scratch;
const { makeDesignTool } = await import("./design-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const { DESIGN_TOOL } = await import("../core/config.js");
const store = await import("../features/tasks/tasks-store.js");
const { textOf, isError, attacked, dispatched, say } =
  await import("./design-tool-test-support.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

const tasksFile = () => readFileSync(path.join(scratch, ".xenomoon", "tasks.json"), "utf8");
const attack = () => store.readTasks().find((x) => x.kind === "flow")?.flow?.attack;

/** F1, F2 business; F3 tech. */
const KINDED = [
  {
    id: "F1",
    severity: /** @type {const} */ ("P1"),
    kind: "business",
    title: "Biz one",
    text: "biz one",
  },
  {
    id: "F2",
    severity: /** @type {const} */ ("P2"),
    kind: "business",
    title: "Biz two",
    text: "biz two",
  },
  {
    id: "F3",
    severity: /** @type {const} */ ("P1"),
    kind: "tech",
    title: "Tech three",
    text: "tech three",
  },
];

/** Design tool with a fake poster and a fake owner that may act while his screen is open.
 * @param {(input: { issue: string, body: string }) => ({ ok: true } | { error: string })} [poster]
 * @param {() => Promise<unknown>} [owner] */
function rig(poster = () => ({ ok: true }), owner = async () => ({ cancelled: true })) {
  const callers = makeCallerQueue();
  /** @type {{ issue: string, body: string }[]} */
  const posts = [];
  /** @type {unknown[]} */
  const logs = [];
  let screens = 0;
  const tool = makeDesignTool(
    /** @type {any} */ (
      async () => {
        screens += 1;
        return owner();
      }
    ),
    /** @type {any} */ ((/** @type {unknown[]} */ ...a) => void logs.push(a)),
    callers,
    () => ({ ids: {}, failed: [] }),
    (input) => {
      posts.push(input);
      return poster(input);
    },
  );
  let n = 0;
  /** @param {string} agent @param {Record<string, unknown>} input */
  const call = (agent, input) =>
    tool.handler(
      /** @type {any} */ ({
        title: undefined,
        lines: undefined,
        slices: undefined,
        findings: undefined,
        id: undefined,
        why: undefined,
        ...input,
      }),
      dispatched(callers, DESIGN_TOOL, agent, `c-${++n}`),
    );
  return { call, posts, logs, screens: () => screens };
}

const DROP_F1 = {
  op: "drop",
  issue: 84,
  id: "F1",
  findingTitle: "Biz one",
  why: "Out of the contract's scope.",
};

void test("drop: the product-owner drops a business finding; saved, posted once, count left", async () => {
  await attacked(84, KINDED);
  const d = rig();
  const r = await d.call("product-owner", DROP_F1);
  assert.ok(!isError(r), textOf(r));
  assert.match(textOf(r), /F1 \(business\) of #84 is dropped by the product-owner/);
  assert.match(textOf(r), /1 business finding is still undecided/);
  assert.deepEqual(attack()?.drops?.F1?.by, "product-owner");
  assert.equal(attack()?.drops?.F1?.why, "Out of the contract's scope.");
  assert.deepEqual(d.posts, [
    {
      issue: "84",
      body: "Dropped F1 (business) by the product-owner: Out of the contract's scope.",
    },
  ]);
  assert.equal(d.screens(), 0, "drop shows no screen");
});

void test("drop: a namespaced senior-analyst drops a tech finding as the senior-analyst", async () => {
  await attacked(84, KINDED);
  const d = rig();
  const r = await d.call("xenomoon:senior-analyst", {
    op: "drop",
    issue: 84,
    id: "F3",
    findingTitle: "tech THREE",
    why: "Already handled.",
  });
  assert.ok(!isError(r), textOf(r));
  assert.equal(attack()?.drops?.F3?.by, "senior-analyst");
  assert.match(textOf(r), /0 tech findings are still undecided/);
  assert.equal(d.posts[0]?.body, "Dropped F3 (tech) by the senior-analyst: Already handled.");
});

void test("drop: any other caller is refused naming the two agents; an input `by` is ignored", async () => {
  await attacked(84, KINDED);
  const before = tasksFile();
  for (const agent of ["main", "unknown", "coder", "other:product-owner"]) {
    const d = rig();
    const r = await d.call(agent, { ...DROP_F1, by: "product-owner" });
    assert.ok(isError(r), `${agent}: ${textOf(r)}`);
    assert.match(textOf(r), /drop refused[\s\S]*product-owner[\s\S]*senior-analyst/);
    assert.equal(d.posts.length, 0);
  }
  assert.equal(tasksFile(), before);
});

void test("drop: the wrong side is refused by dropFinding; nothing saved, nothing posted", async () => {
  await attacked(84, KINDED);
  const before = tasksFile();
  const d = rig();
  const r = await d.call("product-owner", {
    op: "drop",
    issue: 84,
    id: "F3",
    findingTitle: "Tech three",
    why: "No.",
  });
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /F3 is a tech finding/);
  assert.equal(tasksFile(), before);
  assert.equal(d.posts.length, 0);
});

void test("drop: a failed or throwing post keeps the saved drop and says so", async () => {
  for (const poster of [
    () => ({ error: "gh is down" }),
    () => {
      throw new Error("gh is down");
    },
  ]) {
    rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
    await attacked(84, KINDED);
    const d = rig(/** @type {any} */ (poster));
    const r = await d.call("product-owner", DROP_F1);
    assert.match(textOf(r), /comment on the issue failed \(gh is down\); the drop is saved/);
    assert.equal(attack()?.drops?.F1?.by, "product-owner");
  }
});

void test("drop: no question gate; a bad issue is refused as a drop, with no log line", async () => {
  await attacked(84, KINDED);
  const d = rig();
  const r = await d.call("product-owner", { ...DROP_F1, issue: "x84" });
  assert.ok(isError(r));
  assert.match(textOf(r), /^drop refused: issue "x84" is not a number/);
  assert.equal(d.logs.length, 0);
  const none = await d.call("product-owner", { ...DROP_F1, issue: 85 });
  assert.match(textOf(none), /^drop refused: #85 has no open flow task/);
});

void test("drop while the findings screen is open: the owner's answer is refused as stale", async () => {
  await attacked(84, KINDED);
  const before = rig();
  /** @type {ReturnType<typeof rig>} */
  const d = rig(undefined, async () => {
    const r = await before.call("product-owner", DROP_F1);
    assert.ok(!isError(r), textOf(r));
    return { values: { findings: { F1: "leave", F2: "leave", F3: "leave" } } };
  });
  const r = await d.call("main", {
    op: "findings",
    issue: 84,
    findings: KINDED.map((f) => say(f.id)),
  });
  assert.ok(isError(r), textOf(r));
  assert.match(textOf(r), /changed while the screen was open \(.*a drop or the owner's OK/);
  assert.equal(attack()?.drops?.F1?.by, "product-owner");
  assert.deepEqual(attack()?.answers ?? {}, {});
});
