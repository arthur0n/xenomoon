// Pure rules of the React activity log and running strip (activity-view.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  logRowView,
  timeText,
  filterFor,
  rowVisible,
  agentOptions,
  fmt,
  sweepStale,
  stopRequest,
  markStopping,
  dropTask,
  chipView,
  MAX_CHIP_AGE_MS,
} from "./activity-view.js";

const DIR = "/home/p";
const FOLDERS = { project: DIR };

void test("spawn row: class, agents, parent and child tags, shortened detail", () => {
  const v = logRowView(
    { kind: "spawn", agent: "main", child: "developer", verb: "spawn", detail: `${DIR}/src/a.js` },
    FOLDERS,
  );
  assert.equal(v.className, "log-row is-new spawn");
  assert.equal(v.agents, "main developer");
  assert.deepEqual(
    v.who.map((t) => t.name),
    ["main", "developer"],
  );
  assert.deepEqual(v.who[1], {
    name: "developer",
    title: "Developer",
    sigil: "D",
    role: "Developer",
  });
  assert.equal(v.detail, "src/a.js");
});

void test("a log detail naming a sibling of the project folder is kept in full", () => {
  const v = logRowView(
    { kind: "bash", agent: "main", verb: "bash", detail: `rm -rf ${DIR}-prod` },
    FOLDERS,
  );
  assert.equal(v.detail, "rm -rf /home/p-prod");
});

void test("a log detail inside the install folder shows relative to the install", () => {
  const v = logRowView(
    { kind: "read", agent: "main", verb: "read", detail: "/opt/xm/plugin/docs/x.md" },
    { project: DIR, install: "/opt/xm" },
  );
  assert.equal(v.detail, "plugin/docs/x.md");
});

void test("say row: say class, one tag, the text and no pill", () => {
  const v = logRowView({ kind: "say", agent: "main", text: "hello" }, FOLDERS);
  assert.equal(v.className, "log-row is-new say");
  assert.equal(v.agents, "main");
  assert.equal(v.who.length, 1);
  assert.equal(v.text, "hello");
  assert.equal(v.pill, undefined);
});

void test("a pill repeating the role is dropped; one that adds something is kept", () => {
  assert.equal(logRowView({ kind: "codex", agent: "codex", verb: "reviewer" }, FOLDERS).pill, null);
  const kept = logRowView({ kind: "hermes", agent: "hermes", verb: "Critic" }, FOLDERS).pill;
  assert.deepEqual(kept, { className: "verb-pill verb-hermes", text: "Critic", color: undefined });
});

void test("the entry color rides on the pill", () => {
  const v = logRowView({ kind: "hermes", agent: "hermes", verb: "Critic", color: "#123" }, FOLDERS);
  assert.equal(v.pill?.color, "#123");
});

void test("time text uses a 12-hour clock with 12 for 0", () => {
  assert.equal(timeText(new Date(2026, 0, 1, 0, 5, 9)), "12:05:09 AM");
  assert.equal(timeText(new Date(2026, 0, 1, 12, 0, 0)), "12:00:00 PM");
  assert.equal(timeText(new Date(2026, 0, 1, 13, 7, 0)), "01:07:00 PM");
});

void test("tools filter keeps an unknown kind and drops say and file kinds", () => {
  const tools = filterFor("tools");
  assert.equal(tools("hermes"), true);
  for (const k of ["say", "read", "edit", "write"]) assert.equal(tools(k), false, k);
});

void test("files filter keeps file kinds only; an unknown chip key shows all", () => {
  assert.equal(filterFor("files")("edit"), true);
  assert.equal(filterFor("files")("bash"), false);
  assert.equal(filterFor("nope")("say"), true);
  assert.equal(filterFor(undefined)("say"), true);
});

void test("the agent filter matches the child of a spawn row and respects the chip", () => {
  const row = { kind: "spawn", agents: "main developer" };
  assert.equal(rowVisible("all", "developer", row), true);
  assert.equal(rowVisible("all", "tester", row), false);
  assert.equal(rowVisible("all", "", row), true);
  assert.equal(rowVisible("files", "developer", row), false);
});

void test("picklist is first-seen order, agent then child, no duplicates", () => {
  const opts = agentOptions([
    { kind: "say", agent: "main" },
    { kind: "spawn", agent: "main", child: "developer" },
    { kind: "read", agent: "tester" },
    { kind: "read", agent: "developer" },
  ]);
  assert.deepEqual(opts, [
    { value: "main", label: "Hive" },
    { value: "developer", label: "Developer" },
    { value: "tester", label: "Tester" },
  ]);
});

void test("fmt: seconds under a minute, then minutes and seconds", () => {
  assert.equal(fmt(59), "59s");
  assert.equal(fmt(61), "1m 1s");
});

/** @param {Partial<import("../../core/state.js").RunningAgent>} o */
const run = (o) => ({ id: "a", label: "developer", desc: "", started: 0, background: false, ...o });

void test("stale sweep keeps the same array when nothing is stale and drops old chips", () => {
  const list = [run({ id: "a", started: 1000 })];
  assert.equal(sweepStale(list, 1000 + MAX_CHIP_AGE_MS - 1), list);
  assert.deepEqual(sweepStale(list, 1000 + MAX_CHIP_AGE_MS), []);
});

void test("stop request is refused when stopping or without a task id", () => {
  assert.equal(stopRequest(run({ taskId: "t1", stopping: true })), null);
  assert.equal(stopRequest(run({})), null);
  assert.deepEqual(stopRequest(run({ taskId: "t1" })), {
    message: { type: "stop_task", taskId: "t1" },
    taskId: "t1",
  });
});

void test("marking one chip stopping leaves the others' references", () => {
  const a = run({ id: "a" });
  const b = run({ id: "b" });
  const out = markStopping([a, b], "a");
  assert.equal(out[0]?.stopping, true);
  assert.equal(a.stopping, undefined);
  assert.equal(out[1], b);
});

void test("fallback removal drops by task id and keeps the same array when absent", () => {
  const list = [run({ id: "a", taskId: "t1" }), run({ id: "b", taskId: "t2" })];
  assert.equal(dropTask(list, "t9"), list);
  assert.deepEqual(
    dropTask(list, "t1").map((r) => r.id),
    ["b"],
  );
});

void test("chip view: stop offered only for a background chip with a task id not stopping", () => {
  assert.deepEqual(chipView(run({ desc: "x", background: true, taskId: "t1" })), {
    label: "Developer",
    desc: "x",
    stopping: false,
    canStop: true,
    stopTitle: "Stop this background agent",
  });
  assert.equal(chipView(run({ background: false, taskId: "t1" })).canStop, false);
  assert.equal(chipView(run({ background: true })).canStop, false);
  assert.equal(chipView(run({ background: true, taskId: "t1", stopping: true })).canStop, false);
});

void test("a running chip shows its description with the folders cut out (#107)", () => {
  const r = run({ desc: "review /p/src/a.js and /opt/xm/x" });
  assert.equal(chipView(r, { project: "/p", install: "/opt/xm" }).desc, "review src/a.js and x");
  assert.equal(chipView(r).desc, "review /p/src/a.js and /opt/xm/x", "no folders: in full");
});

void test("a publish's line outlives the chip age limit, is named Publish and has its own stop (#345)", () => {
  const [view, sweep] = [chipView, sweepStale];
  const now = 100_000_000;
  const publish = { id: "publish:7", taskId: "publish:7", label: "publish", desc: "#7: part 2 of 5", started: now - 31 * 60 * 1000, background: true }; // prettier-ignore
  const old = { ...publish, id: "a", taskId: "t1", label: "builder" };
  assert.deepEqual(sweep([publish, old], now), [publish]);
  const v = view(publish);
  assert.deepEqual([v.label, v.desc, v.canStop, v.stopTitle], ["Publish", "#7: part 2 of 5", true, "Stop this publish"]); // prettier-ignore
});
