// #288 slice 2: a wait answered by Other gets its card back when the turn of the session that got
// the words is over (turn end), that session ended, or the server starts; not when the agent moved
// the issue or opened a new card naming it, and not on another session's turn end. The real store
// over a temp project dir; the turn-end hook and the session-end call through the real features.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(testTempDir("xeno-wait-restore-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { restoreOtherWaitsOnBoard } = await import("./tasks-store.wait.restore.js");
const { makeTurnEnd, countPushes } = await import("../../core/turn-end.js");
const { installFeatures } = await import("../../start/install-features.js");
installFeatures();
const { overFor, restoreOtherAndShow, restoreOtherAtEnd, restoreOtherAtStart } = await import("../../core/restore-other.js"); // prettier-ignore
const { trackSession, registerLive, dropLive, untrackSession: untrack } = await import("../../core/registry.js"); // prettier-ignore
/** S1 and S2 are live sessions unless a test ends one; the board names them by SDK id (#327). */
const s1 = /** @type {import("../../core/connection.js").LiveSession} */ (/** @type {unknown} */ ({ key: "k1", id: "S1" })); // prettier-ignore
const s2 = /** @type {import("../../core/connection.js").LiveSession} */ (/** @type {unknown} */ ({ key: "k2", id: "S2" })); // prettier-ignore
/** Session `ls` ends. @param {import("../../core/connection.js").LiveSession} ls */
const untrackSession = (ls) => {
  untrack(ls);
  dropLive(/** @type {string} */ (ls.id));
};

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const W = "waiting-owner";
const NOW = "2026-12-27T00:00:00.000Z";

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(path.join(dir, "settings.json"));
  for (const ls of [s1, s2]) {
    trackSession(ls);
    registerLive(/** @type {string} */ (ls.id), ls);
  }
});

/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(readFileSync(tasksFile, "utf8")));
  return /** @type {Task[]} */ (parsed);
};
/** @returns {WaitFlow} */
const state = () => /** @type {WaitFlow} */ (board().find((t) => t.kind === "flow")?.flow);
const card = () => store.openWaitCard(board(), 84);

/** #84 in Waiting for the owner from Build, its card answered by Other from session `session`. */
function otherAnswered(session = "S1", words = "split it in two first") {
  mkdirSync(dir, { recursive: true });
  const flow = { issue: "84", at: "build", triage: 0, fix: 0, prFix: 0 };
  const task = { id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW }; // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([{ ...task, flow }]));
  store.applyTaskOp({ op: "flow", issue: 84, to: W, why: "The owner must choose." }, NOW);
  const c = /** @type {Task} */ (card());
  const r = store.applyTaskOp({ op: "update", id: c.id, answer: words, typed: true }, NOW, { by: "owner", session }); // prettier-ignore
  assert.equal(r.error, undefined);
  assert.equal(card(), undefined, "Other closed it");
  return c;
}

/** The session turn-end hook of session `key`, ended once; `typed` inputs arrived during the turn
 * (the turn's own one comes on top). @param {string} key @param {number} [running] @param {number} [typed] */
function turnEnds(key, running = 0, typed = 0) {
  const inbox = countPushes({ push: (/** @type {object} */ _turn) => undefined });
  const onTurnEnd = makeTurnEnd({
    readTasks: () => store.readTasks(),
    pending: { size: 0 },
    runningAgents: () => running,
    inbox,
    busy: { value: false },
    abort: new AbortController(),
    later: () => undefined,
    key,
  });
  for (let i = 0; i <= typed; i++) inbox.push({ type: "user" });
  onTurnEnd(/** @type {import("../../core/stream.js").SDKMessage} */ (/** @type {unknown} */ ({ type: "result", subtype: "success", is_error: false }))); // prettier-ignore
}

test("the turn end of the session that got the words brings the card back with his words; another session's does not", () => {
  const first = otherAnswered("S1");
  turnEnds("S2");
  assert.equal(card(), undefined, "another session's turn end restores nothing");
  turnEnds("S1", 1);
  assert.equal(card(), undefined, "a helper of S1 still runs: not yet");
  turnEnds("S1");
  const back = /** @type {Task} */ (card());
  assert.ok(back, "the card is back");
  assert.notEqual(back.id, first.id);
  assert.match(back.note ?? "", /Your words before \(Other\): "split it in two first"/);
  assert.equal(back.askedBy, "S1");
  assert.deepEqual(state().wait, { card: back.id }, "a normal wait again: not answered");
  assert.equal(state().at, W);
});

test("the session end and the server start bring the card back too", () => {
  otherAnswered("S1");
  restoreOtherAtEnd("S2");
  assert.equal(card(), undefined);
  restoreOtherAtEnd("S1");
  assert.ok(card(), "session end");
  otherAnswered("S1");
  restoreOtherAtStart();
  assert.ok(card(), "server start: S1 still tracked, yet every wait comes back");
});

test("the real call sites use them: runSession's finally and the server's onListening", () => {
  // The stream's `finally` and onListening need a real SDK run and a listening server; the test
  // holds the call in the source instead (#288 fix round 1, finding 5).
  const src = (/** @type {string} */ rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
  const session = src("../../core/session.js");
  assert.match(session, /import \{ restoreOtherAtEnd \} from "\.\/restore-other\.js";/);
  // The session's end handler, which guardedChat (ui/lib/own-folder-changes.js) runs in its
  // `finally` on every exit, a refused resume included (#334); the SDK id since #327.
  assert.match(session, /void guardedChat\([\s\S]*?onEnd: \(\) => \{[\s\S]*?teardown\(ls\);\s*restoreOtherAtEnd\(ls\.id\);/); // prettier-ignore
  const server = src("../../start/project-server.js");
  assert.match(server, /import \{ restoreOtherAtStart \} from "\.\.\/core\/restore-other\.js";/);
  assert.match(server, /reapHandoffs\(\);[^}]*restoreOtherAtStart\(\);/s);
});

test("a restore that opened a card sends the board to the pages; one that opened none sends nothing", () => {
  /** @type {unknown[]} */
  const shown = [];
  const show = (/** @type {unknown} */ m) => {
    shown.push(m);
  };
  otherAnswered("S1");
  assert.deepEqual(
    restoreOtherAndShow((s) => s === "S2", show),
    [],
  );
  assert.equal(shown.length, 0);
  const ids = restoreOtherAndShow((s) => s === "S1", show);
  assert.equal(ids.length, 1);
  assert.deepEqual(shown, [{ type: "tasks", tasks: store.readTasks() }]);
});

test("words still queued for the session: its turn end keeps the card closed; the next one restores", () => {
  otherAnswered("S1");
  turnEnds("S1", 0, 1);
  assert.equal(card(), undefined, "the Other words came in during the turn and wait for the next");
  turnEnds("S1");
  assert.ok(card());
});

test("the words went to a session that is gone: any session's turn end or end restores the card", () => {
  otherAnswered("S1");
  untrackSession(s1);
  turnEnds("S2");
  assert.ok(card(), "S2's turn end");
  otherAnswered("S1");
  restoreOtherAtEnd("S2");
  assert.ok(card(), "S2's end");
  assert.equal(overFor("S2", () => true)("S1"), false, "S1 live: not S2's to restore");
});

test("a restored card answered by a button moves as before; Other on it repeats the cycle", () => {
  otherAnswered("S1");
  restoreOtherWaitsOnBoard(() => true, NOW);
  const back = /** @type {Task} */ (card());
  assert.equal(store.applyTaskOp({ op: "update", id: back.id, answer: "hold on", typed: true }, NOW, { by: "owner", session: "S1" }).error, undefined); // prettier-ignore
  assert.equal(card(), undefined);
  restoreOtherWaitsOnBoard(() => true, NOW);
  const again = /** @type {Task} */ (card());
  assert.match(again.note ?? "", /"hold on"/);
  assert.equal(store.applyTaskOp({ op: "update", id: again.id, answer: "Go on at Build" }, NOW, { by: "owner" }).error, undefined); // prettier-ignore
  assert.equal(state().at, "build");
});

test("the agent acted: a moved issue, or a new open card naming the issue, gets nothing back", () => {
  otherAnswered("S1");
  assert.equal(store.applyTaskOp({ op: "flow", issue: 84, to: "build" }, NOW).error, undefined);
  assert.deepEqual(
    restoreOtherWaitsOnBoard(() => true, NOW),
    [],
  );
  assert.equal(board().filter((t) => t.wait === true && t.status !== "done").length, 0);
  otherAnswered("S1");
  const filed = store.addQuestion({ question: "#84: which half first?", options: [{ label: "A", meaning: "the API half" }, { label: "B", meaning: "the page half" }], preset: { issue: 84 }, agent: "main", why: "The owner said split it.", now: NOW }); // prettier-ignore
  assert.equal(filed.refusal, undefined);
  assert.deepEqual(
    restoreOtherWaitsOnBoard(() => true, NOW),
    [],
  );
  assert.equal(card(), undefined);
});
