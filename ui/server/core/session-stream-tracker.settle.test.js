// #270: a helper's board rows close by the helper's own id (the row's agentId = the SDK task_id of
// its task events) when it ends, fails or is stopped, also with no chip seen, and when its session
// closes; the turn-end sweep of any session leaves a row with an id alone, so a helper running in
// another session keeps its rows. The owner's wait card is never touched. Fake SDK messages over
// the real tasks store in a temp GAME_DIR: no CLI, no GitHub.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-settle-"));
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
});

const { trackMessage, settleAllBackground } = await import("./session-stream-tracker.js");
const { installFeatures } = await import("../start/install-features.js");
installFeatures();

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKMessage} SDKMessage */

const dir = path.join(project, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const NOW = "2026-12-26T00:00:00.000Z";

/** A helper's row as the grant hook files it: label "background", the helper's id.
 * @param {string} id @param {string} agentId @returns {Task} */
const row = (id, agentId) => ({
  id,
  title: `${agentId} work ${id}`,
  owner: "agent",
  status: "in_progress",
  agent: "background",
  agentId,
  created: NOW,
});

/** #84 waits for the owner on card w1; the card carries helper A's id (an older board gave it to
 * the agent), so only the wait keeps it open. @returns {Task[]} */
const waiting = () => [
  { id: "f1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", flow: { issue: "84", at: "waiting-owner", from: "build", triage: 0, fix: 0, wait: { card: "w1" } }, created: NOW }, // prettier-ignore
  { id: "w1", title: "#84 waits", owner: "agent", status: "pending", kind: "question", issue: 84, wait: true, options: ["build"], agent: "background", agentId: "A", created: NOW }, // prettier-ignore
];

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  /** @type {Task[]} */
  const board = [
    row("a1", "A"),
    row("a2", "A"),
    row("b1", "B"),
    row("c1", "C"),
    row("n1", "N"),
    row("d1", "D"),
    row("f2", "F"),
    ...waiting(),
  ];
  writeFileSync(tasksFile, JSON.stringify(board, null, 2) + "\n");
});

/** id → status of the stored board. */
const statusOf = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(readFileSync(tasksFile, "utf8")));
  const list = /** @type {Task[]} */ (parsed);
  return new Map(list.map((t) => [t.id, t.status]));
};

/** One session's tracker state. */
const session = () => ({
  agentByTool: new Map(),
  bgSpawns: new Set(),
  bgBoard: new Map(),
  runningByTask: new Map(),
  send: () => undefined,
});

/** @param {object} m */
const msg = (m) => /** @type {SDKMessage} */ (/** @type {unknown} */ (m));
/** task_started of helper `id`, a developer. @param {string} id */
const started = (id) =>
  msg({ type: "system", subtype: "task_started", task_id: id, tool_use_id: `tu-${id}`, subagent_type: "developer", description: "dev work" }); // prettier-ignore
/** task_notification of helper `id`. @param {string} id @param {string} status */
const ended = (id, status) => msg({ type: "system", subtype: "task_notification", task_id: id, status }); // prettier-ignore
const turnEnd = msg({ type: "result", subtype: "success", is_error: false });

void test("#270: helper A ends: its rows close, other helpers' rows and the wait card stay open", () => {
  const s1 = session();
  trackMessage(started("A"), s1);
  trackMessage(started("B"), s1);
  trackMessage(ended("A", "completed"), s1);
  const st = statusOf();
  assert.equal(st.get("a1"), "done");
  assert.equal(st.get("a2"), "done");
  assert.equal(st.get("b1"), "in_progress");
  assert.equal(st.get("w1"), "pending", "the owner's wait card is never touched");
});

void test("#270: the turn end of session 2 leaves the rows of helper B, still running in session 1", () => {
  const s1 = session();
  const s2 = session();
  trackMessage(started("B"), s1);
  trackMessage(turnEnd, s2);
  trackMessage(turnEnd, s1);
  const st = statusOf();
  assert.equal(st.get("b1"), "in_progress");
  assert.equal(st.get("w1"), "pending");
});

void test("#270: helper C stopped, and helper F failed: their rows close", () => {
  const s1 = session();
  trackMessage(started("C"), s1);
  trackMessage(started("F"), s1);
  trackMessage(ended("C", "stopped"), s1);
  trackMessage(ended("F", "failed"), s1);
  assert.equal(statusOf().get("c1"), "done");
  assert.equal(statusOf().get("f2"), "done");
  assert.equal(statusOf().get("b1"), "in_progress");
});

void test("#270: a helper whose chip was never seen: its end still closes its rows", () => {
  trackMessage(ended("N", "completed"), session());
  assert.equal(statusOf().get("n1"), "done");
  assert.equal(statusOf().get("a1"), "in_progress");
});

void test("#270: an end of a helper with no open row, or the same end twice, writes and sends no board", () => {
  /** @type {string[]} */
  const sent = [];
  const s1 = { ...session(), send: (/** @type {{ type?: string }} */ o) => void (o.type === "tasks" && sent.push(o.type)) }; // prettier-ignore
  trackMessage(ended("A", "completed"), s1);
  assert.deepEqual(sent, ["tasks"], "the first end closes A's rows and sends the board");
  /** The board file's inode and change time: a write (temp file + rename) changes both. */
  const stamp = () => {
    const s = statSync(tasksFile, { bigint: true });
    return `${s.ino}:${s.mtimeNs}`;
  };
  const before = stamp();
  trackMessage(ended("A", "completed"), s1);
  trackMessage(ended("Z", "completed"), s1);
  assert.equal(stamp(), before, "the board is not written again");
  assert.deepEqual(sent, ["tasks"], "no unchanged board is sent");
});

void test("#270: session teardown closes the rows of each helper still running there, not another's", () => {
  const s1 = session();
  trackMessage(started("D"), s1);
  settleAllBackground(s1);
  const st = statusOf();
  assert.equal(st.get("d1"), "done");
  assert.equal(st.get("b1"), "in_progress");
  assert.equal(st.get("w1"), "pending");
});
