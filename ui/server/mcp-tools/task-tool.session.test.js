// #327: the tasks tool of a session acts in that session, named by its SDK id read at each call (a
// new session gets its id after the tool is built); `persistent` is the owner's word only. Two open
// sessions A and B over the real store in a temp project dir; the owner's typed text is a double.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { asProjectServer, startedOn } from "../core/gh-identity-test-support.js";
import { registerLive, trackSession } from "../core/registry.js";

after(asProjectServer(undefined));

const scratch = realpathSync(testTempDir("xeno-tool-session-"));
process.env.GAME_DIR = scratch;
const { makeTaskTool } = await import("./task-tool.js");
const { args, textOf } = await import("./task-tool-test-support.js");
const store = await import("../features/tasks/tasks-store.js");
const { handleClientMessage } = await import("../core/session-client-messages.js");
const { installFeatures } = await import("../start/install-features.js");
installFeatures();

/** @typedef {import("../core/connection.js").LiveSession} LiveSession */
const dir = path.join(scratch, ".xenomoon");

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  startedOn(path.join(dir, "settings.json"));
  for (const id of ["A", "B"]) {
    const ls = /** @type {LiveSession} */ (/** @type {unknown} */ ({ key: `key-${id}`, id, lastLine: "", busy: { value: false }, runningAgents: 0 })); // prettier-ignore
    trackSession(ls);
    registerLive(id, ls);
  }
});

/** Session `id`'s tool (its id read at each call), the owner's newest typed text `typed`.
 * @param {() => string | null} id @param {string} [typed] */
const toolOf = (id, typed) =>
  makeTaskTool(
    () => {},
    undefined,
    () => [],
    id,
    () => typed,
  );
/** One call. @param {ReturnType<typeof toolOf>} t @param {Parameters<typeof args>[0]} input */
const call = async (t, input) => textOf(await t.handler(args(input), {}));

test("the tool reads the session id at each call: a task added before the SDK named the session has none, one added after has it", async () => {
  /** @type {string | null} */
  let id = null;
  const t = toolOf(() => id);
  await call(t, { op: "add", title: "early", _by: "main" });
  id = "A";
  await call(t, { op: "add", title: "late", _by: "main" });
  const s = (/** @type {string} */ title) => store.readTasks().find((x) => x.title === title)?.session; // prettier-ignore
  assert.equal(s("early"), undefined);
  assert.equal(s("late"), "A");
});

test("A's complete_open through the tool closes A's tasks only; A's answer lists none of B's", async () => {
  const a = toolOf(() => "A");
  const b = toolOf(() => "B");
  await call(a, { op: "add", title: "task of A", _by: "main" });
  await call(b, { op: "add", title: "task of B", _by: "main" });
  const answer = await call(a, { op: "complete_open", _by: "main" });
  assert.doesNotMatch(answer, /task of B/);
  const st = (/** @type {string} */ title) => store.readTasks().find((x) => x.title === title)?.status; // prettier-ignore
  assert.equal(st("task of A"), "done");
  assert.equal(st("task of B"), "pending");
});

test("persistent: the main agent on the owner's newest typed word pins; without the word, or from a helper, it is refused and nothing is written", async () => {
  const said = toolOf(() => "A", "make the release check persistent please");
  const pt = toolOf(() => "A", "persistente, por favor");
  const not = toolOf(() => "A", "keep it around");
  const none = toolOf(() => "A");
  assert.match(await call(not, { op: "add", title: "x", persistent: true, _by: "main" }), /^op "add" refused: only the owner makes a task persistent.*pin on the task's row/); // prettier-ignore
  assert.match(await call(none, { op: "add", title: "x", persistent: true, _by: "main" }), /^op "add" refused/); // prettier-ignore
  assert.match(await call(said, { op: "add", title: "x", persistent: true, _by: "dev" }), /^op "add" refused: only the main agent/); // prettier-ignore
  assert.equal(store.readTasks().length, 0, "nothing written");
  await call(said, { op: "add", title: "release check", persistent: true, _by: "main" });
  const t = store.readTasks()[0];
  assert.equal(t?.persistent, true);
  await call(pt, { op: "update", id: t?.id, persistent: false, _by: "main" });
  assert.equal(store.readTasks()[0]?.persistent, undefined);
  assert.equal(store.readTasks()[0]?.session, "A");
});

test("a text the page built and a card answer are not the owner's typed word; his typed text is", () => {
  /** @type {import("../core/session-client-messages.js").PendingHolder} */
  const holder = { pending: new Map(), activitySeq: 0, id: "A" };
  const deps = { log: () => {}, send: () => {}, inbox: { push: () => {} }, holder, session: /** @type {never} */ ({}) }; // prettier-ignore
  /** @param {object} m */
  const msg = (m) => {
    handleClientMessage(Buffer.from(JSON.stringify(m)), deps);
  };
  msg({ type: "user_input", text: "make it persistent", built: true });
  msg({ type: "task_update", op: "update", id: "t9", answer: "persistent" });
  assert.equal(holder.lastTyped, undefined);
  msg({ type: "user_input", text: "make it persistent" });
  assert.equal(holder.lastTyped, "make it persistent");
});
