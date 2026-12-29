// Pure tests for the Tokens section figures (tokens-view.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TOKENS_NOTE, fmtTokens, sessionRows, tokensRows } from "./tokens-view.js";

/** @typedef {import("./tokens-view.js").Usage} Usage */
/** @typedef {import("./tokens-view.js").UsageSession} UsageSession */

/** @param {Partial<Usage>} more @returns {Usage} */
const usage = (more) => ({
  sessionCount: 3,
  totalCount: 7,
  totals: { input: 1500, output: 999, cacheCreate: 2_000_000, cacheRead: 65_500_000, cost: 1.234 },
  hitRate: 92,
  accepted: 2,
  costPerAcceptedChange: 0.5,
  tokensPerAcceptedChange: 12_000,
  topSessions: [],
  estimatedCount: 0,
  ...more,
});

/** @param {string} name @returns {UsageSession} */
const sess = (name) => ({
  name,
  input: 1000,
  output: 2000,
  cacheCreate: 3000,
  cacheRead: 4_000_000,
  cost: 0.1,
  estimated: false,
  total: 4_006_000,
});

void test("fmtTokens: the compact forms at each boundary", () => {
  assert.equal(fmtTokens(999), "999");
  assert.equal(fmtTokens(1000), "1K");
  assert.equal(fmtTokens(1499), "1K");
  assert.equal(fmtTokens(999_999), "1000K");
  assert.equal(fmtTokens(1_000_000), "1.0M");
  assert.equal(fmtTokens(65_500_000), "65.5M");
});

void test("a cost that holds an estimated start says so, in the total and in the session's row", () => {
  const cost = tokensRows(usage({ estimatedCount: 2 })).find((r) => r.kind === "kv" && r.key.startsWith("cost ("));
  assert.deepEqual(cost, { kind: "kv", key: "cost (2 sessions estimated)", value: "$1.23", hit: true });
  assert.match(sessionRows([{ ...sess("2026-01-01T10-00"), estimated: true }])[0]?.meta ?? "", /· ~\$0\.10$/);
}); // prettier-ignore

void test("tokensRows: the rows in order with hit marks", () => {
  assert.deepEqual(tokensRows(usage({})), [
    { kind: "kv", key: "cache hit rate", value: "92%", hit: true },
    { kind: "divider" },
    { kind: "kv", key: "input", value: "2K" },
    { kind: "kv", key: "output", value: "999" },
    { kind: "kv", key: "cache write", value: "2.0M" },
    { kind: "kv", key: "cache read", value: "65.5M" },
    { kind: "kv", key: "cost", value: "$1.23", hit: true },
    { kind: "divider" },
    { kind: "kv", key: "sessions", value: "3 / 7" },
    { kind: "divider" },
    { kind: "head", text: "per accepted change" },
    { kind: "kv", key: "accepted changes", value: "2" },
    { kind: "kv", key: "cost / accepted", value: "$0.50", hit: true },
    { kind: "kv", key: "tokens / accepted", value: "12K" },
  ]);
});

void test("tokensRows: a null per-accepted figure shows —", () => {
  const rows = tokensRows(usage({ costPerAcceptedChange: null, tokensPerAcceptedChange: null }));
  assert.deepEqual(rows.slice(-2), [
    { kind: "kv", key: "cost / accepted", value: "—", hit: true },
    { kind: "kv", key: "tokens / accepted", value: "—" },
  ]);
});

void test("sessionRows: the newest name is current; stamp from the MM-DDTHH-MM pattern", () => {
  const rows = sessionRows([
    sess("session-2026-12-05T09-30-00"),
    sess("session-2026-12-07T16-05-00"),
  ]);
  assert.deepEqual(rows, [
    {
      current: false,
      label: "12-05 09:30",
      meta: "4.0M tok · $0.10",
      breakdown: "in 1K · out 2K · cW 3K · cR 4.0M",
    },
    {
      current: true,
      label: "12-07 16:05 · current",
      meta: "4.0M tok · $0.10",
      breakdown: "in 1K · out 2K · cW 3K · cR 4.0M",
    },
  ]);
});

void test("sessionRows: no pattern → the first 16 chars", () => {
  const [row] = sessionRows([sess("abcdefghijklmnopqrstuvwxyz")]);
  assert.equal(row?.label, "abcdefghijklmnop · current");
});

void test("sessionRows: empty topSessions gives no rows; the note text", () => {
  assert.deepEqual(sessionRows([]), []);
  assert.equal(
    TOKENS_NOTE,
    "Local estimate from SDK-reported usage — not billing-accurate; cache and cross-device usage may drift from the app meter.",
  );
});
