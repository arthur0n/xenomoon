// #211: a board stop, a free question and an ASYNC TODO name their issue. Through the real paths:
// the tasks and ask tools write the board, the board is read back, its status alerts
// (status.js alertsOf) go through the hub notifier, whose body is the card's own sentence.
// GAME_DIR is one temp project set before the dynamic imports; each test clears its .xenomoon.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-askissue-");
process.env.GAME_DIR = scratch;
const { makeAskTool } = await import("./ask-tool.js");
const { ASK_WHY } = await import("../features/tasks/question-test-support.js");
const { makeTaskTool } = await import("./task-tool.js");
const store = await import("../features/tasks/tasks-store.js");
const { alertsOf } = await import("../core/http/status.js");
const { makeNotifier } = await import("../features/hub/notifier.js");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
});

/** @param {unknown} r @returns {string} */
const textOf = (r) => /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";

/** One tasks-tool call that must not be refused. @param {Record<string, unknown>} input */
async function tasks(input) {
  const r = await makeTaskTool(() => {}).handler(/** @type {any} */ (input), {});
  assert.doesNotMatch(textOf(r), /refused/, textOf(r));
}

/** One free question through the ask tool. @param {Record<string, unknown>} over */
async function ask(over) {
  const tool = makeAskTool(() => {}, /** @type {any} */ (() => {}));
  const input = { question: "Which colour?", why: ASK_WHY, recommendation: "blue", ...over };
  const r = await tool.handler(/** @type {any} */ (input), {});
  assert.doesNotMatch(textOf(r), /refused/, textOf(r));
}

/** The open owner cards read back from the board: [title, note, issue]. */
const cards = () =>
  store
    .readTasks()
    .filter((t) => t.owner === "user" && t.status !== "done")
    .map((t) => [t.title, t.note, t.issue]);

/** The notifications the hub sends for the board's alerts now: [title, body]. */
async function notified() {
  /** @type {NodeJS.ProcessEnv[]} */
  const calls = [];
  const run = async (/** @type {string} */ _f, /** @type {string[]} */ _a, /** @type {{ env: NodeJS.ProcessEnv }} */ { env }) => { calls.push(env); return { status: 0, stdout: "", stderr: "" }; }; // prettier-ignore
  const n = makeNotifier({ platform: "darwin", run, log: () => {} });
  const status = { name: "alpha-app", path: scratch, domain: "webapp", port: 1, pid: 1, state: /** @type {const} */ ("idle"), sessions: 1, lastLine: "", at: "", alerts: alertsOf(store.readTasks()) }; // prettier-ignore
  await n.onRowChange("r1", { kind: "stream", status });
  return calls.map((e) => [e.XM_TITLE, e.XM_BODY]);
}

test("a flow stop: the wait card and its notification say which issue stopped where", async () => {
  await tasks({ op: "flow", issue: 207, to: "design" });
  await tasks({ op: "flow", issue: 207, to: "waiting-owner", why: "The owner must choose." });
  const card = "#207 stopped at Design. Choose where it goes next.";
  assert.deepEqual(
    cards().map(([title, , issue]) => [title, issue]),
    [[card, 207]],
  );
  assert.deepEqual(await notified(), [["alpha-app: #207 waits for you", card]]);
});

test("a free question naming its issue: '#N: question', recommendation as the card's detail", async () => {
  await tasks({ op: "flow", issue: 207, to: "design" });
  await ask({ issue: 207, defaultAction: "blue" });
  const note = "→ recommend: blue (proceeding with: blue)";
  assert.deepEqual(cards(), [["#207: Which colour?", note, 207]]);
  assert.deepEqual(await notified(), [["alpha-app: #207 waits for you", "#207: Which colour?"]]);
});

test("a free question naming no issue counts as the one open flow issue", async () => {
  await tasks({ op: "flow", issue: 207, to: "design" });
  await ask({});
  assert.deepEqual(cards(), [["#207: Which colour?", "→ recommend: blue", 207]]);
});

test("the main session's question with two issues open and none named keeps today's texts", async () => {
  await tasks({ op: "flow", issue: 207, to: "design" });
  await tasks({ op: "flow", issue: 208, to: "design" });
  await ask({ _by: "main" });
  const title = "Which colour?\n→ recommend: blue";
  assert.deepEqual(cards(), [[title, undefined, undefined]]);
  assert.deepEqual(await notified(), [["alpha-app asks you", "Which colour? → recommend: blue"]]);
});

test("ASYNC TODOs: a single add and each batch item keep their issue; an item with none takes the top-level one (#305)", async () => {
  await tasks({ op: "add", owner: "user", title: "Upload the logo", issue: 207 });
  await tasks({
    op: "add",
    issue: 9,
    tasks: [
      { owner: "user", title: "Send the font", issue: 208 },
      { owner: "user", title: "Renew the cert" },
      { title: "agent work", issue: 207 },
    ],
  });
  await tasks({ op: "add", owner: "user", title: "Pay the bill" });
  assert.deepEqual(cards(), [
    ["#207: Upload the logo", undefined, 207],
    ["#208: Send the font", undefined, 208],
    ["#9: Renew the cert", undefined, 9],
    ["Pay the bill", undefined, undefined],
  ]);
  // An agent task keeps its issue too (#305), with no "#N:" in its title.
  const agent = store.readTasks().find((t) => t.owner === "agent");
  assert.deepEqual([agent?.title, agent?.issue], ["agent work", 207]);
  assert.deepEqual(await notified(), [
    ["alpha-app: #207 ASYNC TODO", "#207: Upload the logo"],
    ["alpha-app: #208 ASYNC TODO", "#208: Send the font"],
    ["alpha-app: #9 ASYNC TODO", "#9: Renew the cert"],
    ["alpha-app: ASYNC TODO", "Pay the bill"],
  ]);
});
