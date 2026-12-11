// The project status of a wait written only in chat (#153): an idle session whose text wait stood
// a second time makes the project "waiting" with that line; a card or a running turn wins.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
const { statusPayload } = await import("./status.js");

const ENV = { name: "demo", path: "/p/demo", domain: "webapp", port: 3117, pid: 42 };
const NOW = Date.UTC(2026, 11, 11, 12, 0, 0);
const LINE = "REPORT — one thing waits on you: restart this session";
/** @param {{ line?: string, busy?: boolean, pending?: [number, unknown][] }} [o] */
const fake = (o = {}) =>
  /** @type {import("./status.js").StatusSession} */ (
    /** @type {unknown} */ ({
      pending: new Map(o.pending ?? []),
      busy: { value: o.busy ?? false },
      lastLine: "last text",
      runningAgents: 0,
      activitySeq: 1,
      textWait: { sent: true, line: o.line ?? "" },
    })
  );

test("an idle session's text wait makes the project waiting with its line", () => {
  const p = statusPayload([fake({ line: LINE })], NOW, ENV);
  assert.equal(p.state, "waiting");
  assert.equal(p.lastLine, LINE);
});

test("no text wait line: idle with the last text", () => {
  const p = statusPayload([fake()], NOW, ENV);
  assert.equal(p.state, "idle");
  assert.equal(p.lastLine, "last text");
});

test("a busy session's text wait does not count (the owner spoke or a turn runs)", () => {
  assert.equal(statusPayload([fake({ line: LINE, busy: true })], NOW, ENV).state, "working");
});

test("an open card wins: its text is the line", () => {
  const ask = { msg: { type: "ask", id: 1, boot: "b", input: { questions: [{ question: "Pick?" }] } } }; // prettier-ignore
  const p = statusPayload([fake({ line: LINE, pending: [[1, ask]] })], NOW, ENV);
  assert.equal(p.state, "waiting");
  assert.equal(p.lastLine, "Pick?");
});
