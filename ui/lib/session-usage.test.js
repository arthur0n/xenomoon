// The cost and token rules of a session, on made-up messages and made-up logs in a temp folder.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { costRise, counterOf, logUsage } from "./session-usage.js";
import { folderUsage } from "./session-usage.files.js";
import { testTempDir } from "./test-temp-dir.js";

/** @typedef {import("./session-usage.js").UsageMessage} UsageMessage */

/** @param {number} cost @param {string} [id] @param {number} [output] @returns {UsageMessage} */
const result = (cost, id = "s1", output) => ({
  type: "result",
  session_id: id,
  total_cost_usd: cost,
  usage: { input_tokens: 1 },
  ...(output === undefined ? {} : { modelUsage: { "model-x": { outputTokens: output } } }),
});
/** @param {string} id @param {number} read @param {string} [agent] @returns {UsageMessage} */
const call = (id, read, agent) => ({
  type: "assistant",
  parent_tool_use_id: agent ? "toolu_1" : null,
  ...(agent ? { subagent_type: agent } : {}),
  message: { id, usage: { cache_read_input_tokens: read, output_tokens: 1 } },
});
/** @param {UsageMessage[]} messages */
const usage = (messages) => {
  const log = logUsage();
  for (const m of messages) log.add(m);
  return log.total().usage;
};
/** @param {string} name @param {Record<string, UsageMessage[]>} logs tag → messages */
function folder(name, logs) {
  const dir = testTempDir(`session-usage-${name}-`);
  for (const [tag, messages] of Object.entries(logs)) {
    const lines = messages.map((message) => JSON.stringify({ type: "event", message }));
    writeFileSync(path.join(dir, `session-${tag}.ndjson`), lines.join("\n") + "\n");
  }
  const all = folderUsage(dir);
  return (/** @type {string} */ tag) => all.get(`session-${tag}.ndjson`);
}
const cents = (/** @type {number | undefined} */ n) => Math.round((n ?? NaN) * 100);

test("one log, one session, one turn: the cost is the counter", () => {
  assert.equal(usage([result(0.5)]).cost, 0.5);
});

test("several turns: the cost is the last value, never the sum", () => {
  const u = usage([result(0.1), result(0.25), result(0.4)]);
  assert.equal(u.cost, 0.4);
  assert.equal(u.turns, 3);
});

test("costRise: a turn is the difference; another session or a lower value starts again", () => {
  const at = (/** @type {number} */ c, id = "s1") => ({ id, cost: c, output: 0, tokens: 0 });
  assert.equal(costRise(null, at(2)), 2);
  assert.equal(costRise(at(2), at(5)), 3);
  assert.equal(costRise(at(5), at(5)), 0);
  assert.equal(costRise(at(5), at(1)), 1);
  assert.equal(costRise(at(5), at(7, "s2")), 7);
});

test("a resumed log starts from the last value of the log before it, output too", () => {
  const u = folder("resumed", {
    "2026-01-01": [call("m1", 9e6), total(2, 2, 100), total(10, 9, 400)],
    "2026-01-02": [result(3, "other", 50)],
    "2026-01-03": [call("m2", 1e6), total(11, 10, 450), call("m3", 3e6), total(14, 13, 900)],
  });
  assert.equal(cents(u("2026-01-01")?.cost), 1000);
  assert.equal(cents(u("2026-01-02")?.cost), 300);
  assert.equal(cents(u("2026-01-03")?.cost), 400);
  assert.equal(u("2026-01-03")?.output, 500);
});

/** A result whose counter holds `millions` of tokens. @param {number} cost @param {number} millions
 * @param {number} [output] @returns {UsageMessage} */
const total = (cost, millions, output = 0) => ({
  ...result(cost),
  modelUsage: {
    "model-x": { cacheReadInputTokens: millions * 1e6, outputTokens: output },
  },
});
/** Which start each log got, in cents, and whether it is an estimate.
 * @param {ReturnType<typeof folder>} u @param {string} tag */
const startIn = (u, tag) => [cents(u(tag)?.startCost), u(tag)?.startEstimated];

test("a log that resumed from the log before the previous one starts from that log's last value", () => {
  const u = folder("skip", {
    a: [call("a1", 10e6), total(60, 10)],
    b: [call("b1", 4e6), total(71, 14)],
    c: [call("c1", 0.5e6), total(63, 10.5)],
    d: [call("d1", 0.1e6), total(71.6, 14.1)],
  });
  assert.equal(cents(u("d")?.cost), 60, "d resumed from b, not from c");
  assert.deepEqual(startIn(u, "d"), [7100, false]);
  assert.deepEqual(startIn(u, "c"), [6000, false], "c resumed from a, not from b");
});

test("a counter that restarted at zero and passed the old value in its first turn starts from zero", () => {
  const u = folder("restart", {
    a: [call("a1", 7e6), total(7.5, 7)],
    b: [call("b1", 13e6), total(10.5, 13.2), call("b2", 20e6), total(34.5, 33.5)],
  });
  assert.deepEqual(startIn(u, "b"), [0, false]);
  assert.equal(cents(u("b")?.cost), 3450);
});

test("the same in a third log, with the calls its log does not record", () => {
  const u = folder("third", {
    a: [call("a1", 7e6), total(7.5, 7)],
    b: [call("b1", 33e6), total(34.5, 33.5)],
    c: [call("c1", 387e6), total(246, 392), call("c2", 40e6), total(274, 433)],
  });
  assert.deepEqual(startIn(u, "c"), [0, false]);
  assert.equal(cents(u("c")?.cost), 27400);
});

test("work after the last result of a killed log is in the counter the next log starts from", () => {
  const u = folder("tail", {
    a: [call("a1", 7e6), total(7, 7), call("a2", 10e6)],
    b: [call("b1", 0.5e6), total(17, 17.6)],
  });
  assert.deepEqual(startIn(u, "b"), [700, false], "the killed turn is paid in the log after it");
});

test("a resumed log that no earlier log explains gets an estimated start, by its share of the tokens", () => {
  const u = folder("unknown", {
    a: [call("a1", 7e6), total(7, 7, 100)],
    b: [call("b1", 5e6), total(40, 20, 800), call("b2", 1e6), total(42, 21, 900)],
  });
  assert.deepEqual(startIn(u, "b"), [3000, true], "15M of the 20M tokens were carried in");
  assert.equal(cents(u("b")?.cost), 1200);
  assert.equal(u("b")?.output, 300);
});

test("a resumed log whose earlier log is gone is an estimate, a new session never is", () => {
  const lines = [call("m1", 1e6), total(3, 3)];
  const dir = testTempDir("session-usage-status-");
  const text = lines.map((message) => JSON.stringify({ type: "event", message }));
  const status = JSON.stringify({ type: "status", text: "resumed session 0a1b2c3d…" });
  writeFileSync(path.join(dir, "session-new.ndjson"), text.join("\n"));
  const other = text.map((l) => l.replaceAll('"s1"', '"s2"'));
  writeFileSync(path.join(dir, "session-resumed.ndjson"), [status, ...other].join("\n"));
  const all = folderUsage(dir);
  assert.deepEqual(
    ["new", "resumed"].map((t) => all.get(`session-${t}.ndjson`)?.startEstimated),
    [false, true],
  );
  assert.equal(cents(all.get("session-resumed.ndjson")?.cost), 100);
});

test("without modelUsage a resumed log starts from the newest lower value, as an estimate", () => {
  const u = folder("blind", { a: [result(10)], b: [result(12)], c: [result(1.5), result(2.5)] });
  assert.deepEqual(startIn(u, "b"), [1000, true]);
  assert.deepEqual(startIn(u, "c"), [0, true]);
});

test("tokens: one per message id, sub-agents included and named", () => {
  const u = usage([call("m1", 100), call("m1", 100), call("m2", 30, "tester"), result(1)]);
  assert.equal(u.cacheRead, 130);
  assert.equal(u.input, 0, "result.usage is the main session only and is not added");
  assert.deepEqual(u.byAgent, { main: 101, tester: 31 });
});

test("output: from the modelUsage counter, else from the messages", () => {
  assert.equal(usage([call("m1", 5), result(1, "s1", 700)]).output, 700);
  assert.equal(usage([call("m1", 5), result(1)]).output, 1);
});

test("a log killed before its first result has tokens, no cost, and is incomplete", () => {
  const u = usage([call("m1", 100)]);
  assert.deepEqual([u.incomplete, u.cost, u.cacheRead], [true, 0, 100]);
});

test("counterOf: a result without a cost is no counter", () => {
  assert.equal(counterOf({ type: "result" }), null);
});

test("folderUsage: a folder that does not exist is empty", () => {
  assert.equal(folderUsage(path.join(testTempDir("session-usage-none-"), "no")).size, 0);
});
