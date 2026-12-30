// #327 slice 1: a reopened chat is the same session again. The board names a session by its SDK id:
// a reopen by ?resume (and Continue after a restart, which starts the session the same way) has
// that id at once, so its tasks and goal are its own again; two tabs on one chat are one session;
// when the SDK names a resumed chat with a new id, its board marks move to it. Real handleConnection
// and buildSessionHooks, `run` a double (no SDK query), the real store over a temp project dir.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
const scratch = realpathSync(testTempDir("xeno-session-id-"));
process.env.GAME_DIR = scratch;
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { handleConnection, startSession } = await import("./session.js");
const { liveSessions, isLiveId } = await import("./registry.js");
const { teardown, buildSessionHooks } = await import("./connection.js");
const { features } = await import("./feature-port.js");
const { pageShows } = await import("../../lib/task-reach.js");
const { makeTaskTool } = await import("../mcp-tools/task-tool.js");
const { args, textOf } = await import("../mcp-tools/task-tool-test-support.js");
const store = { readTasks: () => features().tasks.readTasks() };

/** @typedef {import("../../lib/types.js").Task} Task */
const dir = path.join(scratch, ".xenomoon");
const NOW = "2026-12-30T00:00:00.000Z";

beforeEach(() => {
  mock.method(console, "log", () => {});
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  /** @type {Partial<Task>[]} */
  const board = [
    {
      id: "t1",
      title: "unfinished of chat-a",
      owner: "agent",
      status: "pending",
      session: "chat-a",
    },
    { id: "t2", title: "of chat-b", owner: "agent", status: "pending", session: "chat-b" },
    { id: "g", title: "goal a", owner: "user", status: "in_progress", kind: "objective", session: "chat-a" }, // prettier-ignore
    { id: "q", title: "Which?", owner: "user", status: "pending", kind: "question", askedBy: "chat-a" }, // prettier-ignore
    { id: "f", title: "#5", owner: "agent", status: "in_progress", kind: "flow", flow: { issue: "5", at: "build", triage: 0, fix: 0, session: "chat-a" } }, // prettier-ignore
  ];
  writeFileSync(path.join(dir, "tasks.json"), JSON.stringify(board.map((t) => ({ created: NOW, ...t })))); // prettier-ignore
});
afterEach(() => {
  for (const ls of liveSessions()) teardown(ls);
  mock.restoreAll();
});

test("a chat reopened by ?resume, or by Continue after a restart, is the same session: its unfinished task and goal are its own again", async () => {
  const byContinue = startSession({ resumeId: "chat-a", keyHash: "h" }, () => {});
  assert.equal(byContinue.id, "chat-a");
  assert.ok(isLiveId("chat-a"));
  // Its tasks tool, as the session builds it (the id read at each call); the answer is its list.
  const tool = makeTaskTool(
    () => {},
    undefined,
    () => [],
    () => byContinue.id,
  );
  const list = textOf(await tool.handler(args({ op: "add", title: "next", _by: "main" }), {}));
  assert.match(list, /^OBJECTIVE: goal a\n/);
  assert.match(list, /unfinished of chat-a/);
  assert.doesNotMatch(list, /of chat-b/);
});

/** A socket double. */
const socket = () =>
  /** @type {import("ws").WebSocket} */ (
    /** @type {unknown} */ ({
      readyState: 1,
      OPEN: 1,
      on: () => {},
      send: () => {},
      close: () => {},
    })
  );

test("two tabs on one chat (?resume twice): still one session", () => {
  /** @type {Array<string | null>} */
  const runs = [];
  const run = (/** @type {{ resumeId: string | null }} */ d) => void runs.push(d.resumeId);
  const req = /** @type {import("node:http").IncomingMessage} */ ({ url: "/?resume=chat-a&tab=one" }); // prettier-ignore
  handleConnection(socket(), req, run);
  handleConnection(socket(), /** @type {never} */ ({ url: "/?resume=chat-a&tab=two&takeover=1" }), run); // prettier-ignore
  assert.deepEqual(runs, ["chat-a"]);
  assert.equal(liveSessions().length, 1);
});

test("the SDK names a resumed chat anew: its task, goal, question and issue move to the new id, and its page is told the new id", () => {
  const ls = startSession({ resumeId: "chat-a" }, () => {});
  /** @type {unknown[]} */
  const sent = [];
  const send = (/** @type {unknown} */ m) => void sent.push(m);
  const { onSessionId } = buildSessionHooks({ ls, send, session: ls.session, runningByTask: new Map() }); // prettier-ignore
  ls.announced = true;
  onSessionId("chat-a2");
  const t = (/** @type {string} */ id) => store.readTasks().find((x) => x.id === id);
  assert.equal(t("t1")?.session, "chat-a2");
  assert.equal(t("g")?.session, "chat-a2");
  assert.equal(t("q")?.askedBy, "chat-a2");
  assert.equal(t("f")?.flow?.session, "chat-a2");
  assert.equal(t("t2")?.session, "chat-b");
  assert.ok(isLiveId("chat-a2"));
  assert.equal(isLiveId("chat-a"), false);
  // The page is told the new id, and its Tasks filter (the page's rule, ui/lib/task-reach.js) with
  // that id shows the moved task and goal.
  const told = /** @type {Array<{ type?: string, id?: string }>} */ (sent).filter((m) => m.type === "session"); // prettier-ignore
  assert.deepEqual(
    told.map((m) => m.id),
    ["chat-a2"],
  );
  const me = told.at(-1)?.id;
  const open = (/** @type {string} */ id) => id === me || id === "chat-b";
  const shown = store
    .readTasks()
    .filter((x) => pageShows(x, me, open))
    .map((x) => x.id);
  for (const id of ["t1", "g"]) assert.ok(shown.includes(id), id);
  assert.equal(shown.includes("t2"), false);
});
