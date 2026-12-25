// session-start-size (#257): the size of a fresh session start, and the tools its main session
// rarely calls, read from the project's session logs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseJSON } from "../../lib/json.js";
import { run } from "./session-start-size.js";

/** @typedef {ReturnType<typeof import("./session-start-size.js").report>} Report */

const FIRST = "Reply ok. Use no tools.";

/** @param {string} sid @param {string[]} tools */
const init = (sid, tools = ["Read", "Glob", "ListAgents"]) => ({
  dir: "out",
  type: "event",
  message: { type: "system", subtype: "init", session_id: sid, tools },
});
/** @param {string} text */
const input = (text) => ({ dir: "in", type: "user_input", text });
/** @param {string} id @param {string|null} parent @param {object[]} content @param {number} [base] */
const assistant = (id, parent, content, base = 100) => ({
  dir: "out",
  type: "event",
  message: {
    type: "assistant",
    parent_tool_use_id: parent,
    message: {
      id,
      content,
      usage: { input_tokens: base, cache_creation_input_tokens: 1000, cache_read_input_tokens: 20 },
    },
  },
});
/** @param {string} name */
const use = (name) => ({ type: "tool_use", name });

/** A temp install with project alpha-app whose logs are `logs` (tag → lines). */
function project(/** @type {Record<string, object[]>} */ logs) {
  const root = mkdtempSync(path.join(os.tmpdir(), "start-size-"));
  const dir = path.join(root, "alpha-app");
  const logDir = path.join(dir, ".xenomoon", "logs");
  mkdirSync(logDir, { recursive: true });
  for (const [tag, lines] of Object.entries(logs))
    writeFileSync(
      path.join(logDir, `session-${tag}.ndjson`),
      lines.map((l) => JSON.stringify({ ts: tag, ...l })).join("\n") + "\n",
    );
  return { root, dir };
}

/** @param {{ root: string, dir: string }} p @param {string[]} [extra] @returns {Report} */
const report = (p, extra = []) => {
  const r = run(["--project", p.dir, "--json", ...extra], p.root);
  assert.equal(r.code, 0, r.out);
  return /** @type {Report} */ (parseJSON(r.out));
};

test("size: the first main assistant message of a fresh start, once, input + both cache counts", () => {
  const p = project({
    a1: [
      init("s1"),
      input(FIRST),
      assistant("m0", "toolu_x", [use("Read")], 9),
      assistant("m1", null, [{ type: "text", text: "ok" }], 100),
      assistant("m1", null, [{ type: "text", text: "." }], 100),
      assistant("m2", null, [{ type: "text", text: "later" }], 5000),
    ],
  });
  const r = report(p, ["--first", FIRST]);
  assert.deepEqual(r.sizes, [{ tag: "a1", size: 1120 }]);
  assert.equal(r.median, 1120);
});

test("size: several events of the first main message.id, the last one's usage is reported", () => {
  const p = project({
    a1: [
      init("s1"),
      input(FIRST),
      assistant("m1", null, [{ type: "thinking" }], 3),
      assistant("m1", null, [{ type: "text", text: "ok" }], 100),
      assistant("m2", null, [{ type: "text", text: "later" }], 5000),
    ],
  });
  assert.deepEqual(report(p).sizes, [{ tag: "a1", size: 1120 }]);
});

test("size: an event of the first id after a main event of another id does not replace it", () => {
  const p = project({
    a1: [
      init("s1"),
      input(FIRST),
      assistant("m1", null, [{ type: "thinking" }], 3),
      assistant("m1", null, [{ type: "text", text: "ok" }], 100),
      assistant("m2", null, [{ type: "text", text: "later" }], 5000),
      assistant("m1", null, [{ type: "text", text: "stray" }], 7000),
    ],
  });
  assert.deepEqual(report(p).sizes, [{ tag: "a1", size: 1120 }]);
});

test("a resume (its init session_id in an older log) is left out; a log without init too", () => {
  const p = project({
    a1: [init("s1"), input(FIRST), assistant("m1", null, [], 100)],
    a2: [init("s1"), input(FIRST), assistant("m2", null, [], 900)],
    a3: [input(FIRST), assistant("m3", null, [], 900)],
  });
  assert.deepEqual(
    report(p).sizes.map((/** @type {{ tag: string }} */ s) => s.tag),
    ["a1"],
  );
});

test("--first keeps only starts whose first prompt is it, sent before any reply", () => {
  const p = project({
    a1: [init("s1"), input(FIRST), assistant("m1", null, [], 100)],
    a2: [init("s2"), input("something else"), assistant("m2", null, [], 200)],
    a3: [init("s3"), assistant("m3", null, [], 300), input(FIRST)],
  });
  const r = report(p, ["--first", FIRST]);
  assert.equal(r.starts, 1);
  assert.deepEqual(r.sizes, [{ tag: "a1", size: 1120 }]);
  assert.equal(report(p).starts, 3);
});

test("tools: share of fresh starts calling each in the main session, helpers apart, rare under 10%", () => {
  /** @type {Record<string, object[]>} */
  const logs = {};
  for (let i = 0; i < 10; i++) {
    const content = i === 0 ? [use("Glob"), use("Read")] : [use("Read")];
    logs[`a${i}`] = [
      init(`s${i}`),
      input(FIRST),
      assistant(`m${i}`, null, content),
      ...(i < 3 ? [assistant(`h${i}`, "toolu_1", [use("ListAgents")])] : []),
    ];
  }
  logs.b0 = [init("s0"), assistant("mr", null, [use("Glob")])]; // a resume of s0: not counted
  const byTool = Object.fromEntries(
    report(project(logs)).tools.map((/** @type {{ tool: string }} */ t) => [t.tool, t]),
  );
  assert.deepEqual(byTool.Read, {
    tool: "Read",
    main: 10,
    mainShare: 1,
    helper: 0,
    helperShare: 0,
    rare: false,
  });
  assert.deepEqual(byTool.Glob, {
    tool: "Glob",
    main: 1,
    mainShare: 0.1,
    helper: 0,
    helperShare: 0,
    rare: false,
  });
  assert.deepEqual(byTool.ListAgents, {
    tool: "ListAgents",
    main: 0,
    mainShare: 0,
    helper: 3,
    helperShare: 0.3,
    rare: true,
  });
});

test("the text report names the starts and the rare tools", () => {
  const pr = project({ a1: [init("s1"), input(FIRST), assistant("m1", null, [use("Read")])] });
  const r = run(["--project", pr.dir], pr.root);
  assert.equal(r.code, 0);
  assert.match(r.out, /fresh starts: 1/);
  assert.match(r.out, /ListAgents {2}0 \(0%\) {2}0 \(0%\) {2}rare/);
  assert.match(r.out, /Read {2}1 \(100%\) {2}0 \(0%\) {2}$/m);
});
