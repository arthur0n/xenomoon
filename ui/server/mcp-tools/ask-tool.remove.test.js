// The ask tool's kind "remove-issues" (#296): main session only, one card for every issue, filed
// at any step and beside another open card (around chatBusy and the question gate), and an issue
// not on the board told back. GAME_DIR is a temp dir; the handler is called directly, no GitHub.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-ask-remove-");
process.env.GAME_DIR = scratch;
const { makeAskTool } = await import("./ask-tool.js");
const store = await import("../features/tasks/tasks-store.js");
const { inBuild } = await import("./task-tool-test-support.js");

/** @typedef {import("../../lib/types.js").Task} Task */

const NOW = "2026-12-28T10:00:00Z";

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** The ask tool with a capturing send, and its handler for one input. */
function makeAsk() {
  /** @type {unknown[]} */
  const sent = [];
  const tool = makeAskTool((m) => void sent.push(m), /** @type {any} */ (() => {}), "s1");
  /** @param {Record<string, unknown>} input */
  const call = async (input) => {
    const r = /** @type {{ content: { text: string }[], isError?: boolean }} */ (
      await tool.handler(/** @type {any} */ ({ kind: "remove-issues", ...input }), {})
    );
    return { text: r.content[0]?.text ?? "", isError: r.isError === true };
  };
  return { call, sent };
}

/** A flow op through the store. @param {Record<string, unknown>} op */
const flow = async (op) => {
  const res = store.applyTaskOp(/** @type {any} */ ({ op: "flow", _by: "main", ...op }), NOW);
  return [res.error, res.info].filter(Boolean).join("\n");
};

/** The open removal cards. */
const openCards = () =>
  store.readTasks().filter((t) => t.preset === "remove-issues" && t.status !== "done");

test("one single issue at Build, beside an open chat card: the card is filed", async () => {
  await inBuild(flow, 84);
  store.addQuestion({ question: "Which way?", options: [{ label: "Main", meaning: "push to main" }], agent: "main", now: NOW, preset: { preset: "way" }, why: "The way is the owner's." }); // prettier-ignore
  const { call, sent } = makeAsk();
  const r = await call({ issues: [84], _by: "main" });
  assert.equal(r.isError, false, r.text);
  const card = openCards()[0];
  assert.match(
    r.text,
    new RegExp(`^Removal card ${card?.id} is shown in the chat\\. Stop and wait`),
  );
  assert.equal(card?.title, "Remove #84 from the board?");
  assert.equal(card?.askedBy, "s1");
  assert.deepEqual(
    card?.options?.map((o) => (typeof o === "string" ? [o] : [o.label, o.meaning])),
    [
      ["Yes, remove them", "Every issue listed leaves the board now, with what it lists. Its GitHub issue stays open."], // prettier-ignore
      ["No, keep them", "Nothing is removed. Every issue stays at its step."],
    ],
  );
  assert.equal(sent.length, 1);
});

test("main session only; issues are required", async () => {
  await flow({ issue: 84 });
  const { call } = makeAsk();
  for (const by of ["dev", undefined]) {
    const r = await call({ issues: [84], _by: by });
    assert.equal(r.isError, true);
    assert.match(r.text, /is for the main session only/);
  }
  const none = await call({ _by: "main" });
  assert.match(none.text, /needs issues, every issue the owner named/);
  assert.equal(openCards().length, 0);
});

test("an issue not on the board is told to the agent; the card shows the others", async () => {
  await flow({ issue: 84 });
  await flow({ issue: 85 });
  const { call } = makeAsk();
  const r = await call({ issues: [84, "#85", 99], _by: "main" });
  assert.match(r.text, /Not on the board, so not on the card: #99; tell the owner\./);
  assert.equal(openCards()[0]?.title, "Remove 2 issues from the board?");
  assert.deepEqual(openCards()[0]?.removal?.issues, ["84", "85"]);
  const none = await call({ issues: [98, 99], _by: "main" });
  assert.equal(none.isError, true);
  assert.match(none.text, /no open flow on this board for #98, #99; there is nothing to remove/);
});

/** An ordinary chat question (the setup preset "develop", ask-tool.setup.test.js) through the ask tool. */
const askDevelop = async () => {
  const tool = makeAskTool(() => undefined, /** @type {any} */ (() => {}), "s1");
  const r = /** @type {{ content: { text: string }[], isError?: boolean }} */ (
    await tool.handler(/** @type {any} */ ({ kind: "develop", _by: "main" }), {})
  );
  return { text: r.content[0]?.text ?? "", isError: r.isError === true };
};

for (const first of ["removal", "ordinary"])
  test(`an open removal card never blocks an ordinary chat question, nor the reverse (${first} first)`, async () => {
    await flow({ issue: 84 });
    // The setup card reads the project's repo; written after the flow op, so no move reads GitHub.
    const repoFile = path.join(scratch, ".issuekit.json");
    writeFileSync(repoFile, JSON.stringify({ repo: "acme/app" }));
    try {
      const { call } = makeAsk();
      const steps = [async () => call({ issues: [84], _by: "main" }), askDevelop];
      for (const step of first === "removal" ? steps : [...steps].reverse()) {
        const r = await step();
        assert.equal(r.isError, false, r.text);
      }
      assert.equal(openCards().length, 1);
      assert.ok(store.readTasks().find((t) => t.preset === "develop" && t.status !== "done"));
    } finally {
      rmSync(repoFile, { force: true });
    }
  });

test("a newer order with no issue on the board closes the earlier card in the board file", async () => {
  await flow({ issue: 84 });
  const { call, sent } = makeAsk();
  await call({ issues: [84], _by: "main" });
  const old = openCards()[0]?.id ?? "";
  const r = await call({ issues: [99], _by: "main" });
  assert.equal(r.isError, true);
  assert.equal(openCards().length, 0);
  assert.equal(sent.length, 2);
  const yes = store.applyTaskOp({ op: "update", id: old, answer: "Yes, remove them" }, NOW, { by: "owner" }); // prettier-ignore
  assert.match(yes.error ?? "", /is closed; nothing was removed/);
  assert.equal(store.readTasks().filter((t) => t.kind === "flow" && t.status !== "done").length, 1);
});

test("an order with no issue read at all changes nothing: the earlier card stays open and its Yes removes", async () => {
  await flow({ issue: 84 });
  const { call, sent } = makeAsk();
  await call({ issues: [84], _by: "main" });
  const card = openCards()[0]?.id ?? "";
  const r = await call({ issues: ["not-an-issue"], _by: "main" });
  assert.equal(r.isError, true);
  assert.match(r.text, /no issue number in issues; nothing changed\. Not read as an issue: not-an-issue\./); // prettier-ignore
  assert.equal(sent.length, 1);
  assert.deepEqual(
    openCards().map((t) => t.id),
    [card],
  );
  const yes = store.applyTaskOp({ op: "update", id: card, answer: "Yes, remove them" }, NOW, { by: "owner" }); // prettier-ignore
  assert.equal(yes.removal?.outcome, "removed");
  assert.equal(store.readTasks().filter((t) => t.kind === "flow").length, 0);
});

test("a new order closes the old removal card and opens a new one", async () => {
  await flow({ issue: 84 });
  await flow({ issue: 85 });
  const { call } = makeAsk();
  await call({ issues: [84], _by: "main" });
  const old = openCards()[0]?.id;
  await call({ issues: [84, 85], _by: "main" });
  const open = openCards();
  assert.equal(open.length, 1);
  assert.notEqual(open[0]?.id, old);
  assert.equal(store.readTasks().find((t) => t.id === old)?.status, "done");
});
