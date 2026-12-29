// session-cost.js --compare: rates only, the spread between the sessions of the earlier run beside each
// change, no rate per issue on few issues, and no comparison of runs with other limits.
import assert from "node:assert/strict";
import { test } from "node:test";
import { agent, call, OPTIONS, owner, reportOf, result } from "./session-cost.fixture.js";
import { compareRefusal, printCompare } from "./session-cost.compare.js";

let made = 0;
/** A session of its own, of `reads.length` calls that names `issues` issues, from `#first`.
 * @param {number} cost @param {number[]} reads @param {number} issues @param {number} [first] */
const session = (cost, reads, issues, first = 1) => [
  owner(0),
  ...reads.map((read, i) => {
    const ids = i ? [] : Array.from({ length: issues }, (_, n) => first + n);
    const tools = Object.fromEntries(ids.map((n) => [`d${n}`, agent(`work on #${n}`)]));
    return call(i, `m${i}`, { read, tools });
  }),
  result(50, cost, { session_id: `s${(made += 1)}` }),
];
/** Six sessions of one project, no fix between them; they differ as real ones do. */
const SIX = {
  a: session(6, [100, 100], 6, 1),
  b: session(18, [300, 300, 300], 6, 11),
  c: session(9, [120, 180], 6, 21),
  d: session(4, [90], 6, 31),
  e: session(14, [260, 200], 6, 41),
  f: session(5, [80, 120], 6, 51),
};
const row = (/** @type {string} */ text, /** @type {string} */ name) =>
  text.split("\n").find((l) => l.startsWith(`  ${name} `)) ?? "";

test("the same sessions again, only fewer of them: every change is within noise", async () => {
  const { d, e, f } = SIX;
  const text = printCompare(await reportOf(SIX), await reportOf({ d, e, f }));
  const rows = text.split("\n").filter((l) => /-?\d+%/.test(l) && !/ 0%/.test(l));
  assert.ok(rows.length >= 4, text);
  assert.deepEqual(
    rows.filter((l) => !l.includes("within noise")),
    [],
  );
  assert.match(row(text, "cost per issue, $"), /-1\d% .*within noise/);
});

test("a change larger than the spread of the earlier sessions is not marked", async () => {
  const calm = { a: session(1, [100], 1), b: session(1, [110], 1), c: session(1, [90], 1) };
  const text = printCompare(await reportOf(calm), await reportOf({ x: session(1, [50], 1) }));
  assert.match(row(text, "tokens per call"), /100 +50 +-50% +±8\.16$/);
  assert.match(row(text, "cost per call, $"), /1 +1 +0% +±0$/);
});

test("fewer than three earlier sessions give no spread, and the row says so", async () => {
  const one = await reportOf({ a: session(1, [100], 1) });
  const text = printCompare(one, await reportOf({ b: session(1, [50, 50], 1) }));
  assert.match(row(text, "tokens per call"), /100 +50 +-50% +spread unknown/);
  assert.match(row(text, "cost per call, $"), /1 +0\.5 +-50%/);
  assert.doesNotMatch(text, /^ *(cost|tokens) +[\d$]/m, "no totals");
});

test("rates per issue need ten issues in both runs", async () => {
  const few = await reportOf({ a: session(1, [100], 9) });
  const many = await reportOf({ a: session(1, [100], 10) });
  assert.doesNotMatch(printCompare(few, many), /^ {2}\S.* per issue/m);
  assert.match(
    printCompare(few, many),
    /No rate per issue: 9 issues before and 10 after, at least 10/,
  );
  assert.match(row(printCompare(many, many), "cost per issue, $"), /0\.1 +0\.1 +0%/);
});

test("runs with other limits are refused", async () => {
  const lines = { a: session(1, [100], 1) };
  const base = await reportOf(lines);
  const other = await reportOf(lines, { ...OPTIONS, contextThreshold: 200_000 });
  const gate = await reportOf(lines, { ...OPTIONS, gateMinutes: 10 });
  assert.equal(compareRefusal(base, base), null);
  assert.match(compareRefusal(base, other) ?? "", /--context-threshold 150000 .* 200000/);
  assert.match(compareRefusal(base, gate) ?? "", /--gate-minutes 30 .* 10/);
});
