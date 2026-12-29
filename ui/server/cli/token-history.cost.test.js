// A session's cost is what the SDK's cost counter rose in its log, and a record without `costMethod` is marked inflated in both generated views. Temp files only.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { globalSnapshot, measure } from "./token-history.measure.js";
import { INFLATED, renderHtml, renderMd } from "./token-history.render.js";

/** @typedef {import("./token-history.measure.js").RunRecord} RunRecord */

const dir = testTempDir("token-history-cost-");
const logDir = () => dir;
const result = (/** @type {number} */ cost) =>
  JSON.stringify({
    message: { type: "result", total_cost_usd: cost, usage: { input_tokens: 1 } },
  });
writeFileSync(
  path.join(dir, "session-rise.ndjson"),
  [result(0.1), result(0.25), result(0.4)].join("\n") + "\n",
);

test("measure: a session with three rising total_cost_usd values costs the last one", () => {
  const m = measure(["rise"], logDir);
  assert.equal(m.turns, 3);
  assert.equal(m.cost, 0.4);
  assert.equal(m.costPerTurn, 0.1333);
});

test("globalSnapshot: the same session counts its last total_cost_usd, not the sum", () => {
  assert.equal(globalSnapshot(logDir).cost, 0.4);
});

test("measure: a resumed session costs its own part, and tokens include sub-agents", () => {
  const d = testTempDir("token-history-resumed-");
  const line = (/** @type {object} */ message) => JSON.stringify({ message });
  const at = (/** @type {number} */ cost) =>
    line({ type: "result", session_id: "s1", total_cost_usd: cost, usage: { input_tokens: 1 } });
  const call = (/** @type {string} */ id, /** @type {string} */ agent) =>
    line({
      type: "assistant",
      subagent_type: agent,
      message: { id, usage: { cache_read_input_tokens: 50 } },
    });
  writeFileSync(path.join(d, "session-a.ndjson"), [at(3), at(10)].join("\n"));
  writeFileSync(
    path.join(d, "session-b.ndjson"),
    [call("m1", "tester"), call("m1", "tester"), at(11), at(14)].join("\n"),
  );
  const m = measure(["b"], () => d);
  assert.equal(m.cost, 4);
  assert.equal(m.cacheRead, 50);
  assert.deepEqual(m.byAgent, { tester: 50 });
  assert.equal(globalSnapshot(() => d).cost, 14);
  assert.deepEqual(m.estimatedSessions, ["b"], "no modelUsage says what b carried in");
  assert.equal(globalSnapshot(() => d).estimatedSessions, 1);
});

test("a record whose cost holds an estimated start is marked in both views", () => {
  const r = rec("2026-12-20", 1, "rise");
  r.covered.estimatedSessions = ["s"];
  r.global.estimatedSessions = 3;
  const md = renderMd({ records: [r] });
  assert.match(md, /\| 9 \(1 estimated\) \|.*\| 9 \(3 estimated\) \|/);
  assert.match(renderHtml({ records: [r] }), /\$9 \(1 estimated\)<.*\$9 \(3 estimated\)</s);
});

/** Both methods are `costMethod`, as `append` writes them.
 * @param {string} date @param {number} costPerTurn @param {"last" | "rise"} [costMethod] @returns {RunRecord} */
const rec = (date, costPerTurn, costMethod) => ({
  date,
  sessions: ["s"],
  covered: {
    input: 0,
    output: 0,
    cacheCreate: 0,
    cacheRead: 0,
    cost: 9,
    total: 0,
    turns: 1,
    hitRate: 0,
    costPerSession: 9,
    costPerTurn,
    incompleteSessions: [],
  },
  global: { cost: 9, total: 0, hitRate: 0, sessionCount: 1, incompleteSessions: 0 },
  topOffender: "",
  opportunities: [],
  processNote: "",
  ...(costMethod ? { costMethod } : {}),
  ...(costMethod ? { globalCostMethod: costMethod } : {}),
});

const INFL = INFLATED.replace(/[()]/g, "\\$&");

/** A record recosted before F5: covered "last", no global method. @type {RunRecord} */
const recosted = { ...rec("2026-12-15", 1, "last"), globalCostMethod: undefined };

test("renderMd: a recosted record (no globalCostMethod) marks only its global $", () => {
  const md = renderMd({ records: [recosted] });
  const row = md.split("\n").find((l) => l.startsWith("| 2026-12-15 ")) ?? "";
  assert.match(
    row,
    new RegExp(`^\\| 2026-12-15 \\| 1 \\| 9 \\| .*\\| 1 \\| 9 ${INFL} \\| 0k \\| 0 \\|$`),
  );
});

test("renderHtml: a recosted record marks its global $ cell and the global tile only", () => {
  const html = renderHtml({ records: [recosted] });
  assert.match(html, new RegExp(`<td class="n">\\$9 ${INFL}</td>`));
  assert.match(html, new RegExp(`<div class="v">\\$9 ${INFL}</div>`));
  assert.equal(html.split(INFLATED).length - 1, 2);
});

test("renderMd: only the record without costMethod is marked inflated (summed)", () => {
  const md = renderMd({ records: [rec("2026-12-01", 5), rec("2026-12-14", 1, "last")] });
  const row = (/** @type {string} */ d) => md.split("\n").find((l) => l.startsWith(`| ${d} `));
  assert.match(
    row("2026-12-01") ?? "",
    new RegExp(`\\| 9 ${INFLATED.replace(/[()]/g, "\\$&")} \\|`),
  );
  assert.doesNotMatch(row("2026-12-14") ?? "", /inflated/);
});

test("a record without the sub-agents is marked main only, with no hit-rate difference to a new one", () => {
  const old = { ...rec("2026-12-01", 5), method: /** @type {const} */ ("main-only") };
  const now = rec("2026-12-14", 1, "rise");
  now.method = "all-agents";
  now.global.hitRate = 90;
  const rows = renderMd({ records: [old, now] }).split("\n");
  assert.match(
    rows.find((l) => l.startsWith("| 2026-12-01 ")) ?? "",
    /0k main only .*0k main only/,
  );
  assert.doesNotMatch(rows.find((l) => l.startsWith("| 2026-12-14 ")) ?? "", /main only/);
  assert.doesNotMatch(renderHtml({ records: [old, now] }), /▲90/);
});

test("renderHtml: inflated mark, and no $/turn difference across methods, only within one", () => {
  const mixed = renderHtml({ records: [rec("2026-12-01", 5), rec("2026-12-14", 1, "last")] });
  // The old record marks its covered $ and its global $; the new one marks nothing.
  assert.equal(mixed.split(INFLATED).length - 1, 2);
  assert.doesNotMatch(mixed, /class="d (up|dn)">▼4/);
  const same = renderHtml({
    records: [rec("2026-12-13", 5, "last"), rec("2026-12-14", 1, "last")],
  });
  assert.doesNotMatch(same, /inflated/);
  assert.match(same, /class="d up">▼4/);
});
