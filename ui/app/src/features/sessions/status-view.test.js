import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contextMeter,
  planUsage,
  usageText,
  sessionModelText,
  topbarModelText,
  nextMeta,
} from "./status-view.js";

const sess = (/** @type {number | undefined} */ contextPct) => ({
  model: "m",
  status: "",
  contextPct,
  contextTokens: 123456,
  contextMax: 200000,
});

void test("context meter: no pct gives an empty meter with base classes", () => {
  assert.deepEqual(contextMeter(sess(undefined)), {
    width: "0",
    barClass: "ctx-bar",
    labelClass: "ctx-label",
    label: "",
  });
});

void test("context meter: level boundaries, rounding and the 100% cap", () => {
  const m = (/** @type {number} */ p) => contextMeter(sess(p));
  assert.deepEqual(
    [m(49.6).width, m(49.6).barClass, m(49.6).labelClass],
    ["50%", "ctx-bar", "ctx-label"],
  );
  assert.deepEqual([m(50).barClass, m(50).labelClass], ["ctx-bar ctx-warn", "ctx-label"]);
  assert.deepEqual(
    [m(69.9).width, m(69.9).barClass, m(69.9).labelClass],
    ["70%", "ctx-bar ctx-warn", "ctx-label"],
  );
  assert.deepEqual([m(70).barClass, m(70).labelClass], ["ctx-bar ctx-hot", "ctx-label ctx-hot"]);
  assert.equal(m(150).width, "100%");
});

void test("context meter: label numbers in thousands and the rounded pct", () => {
  assert.equal(contextMeter(sess(61.7)).label, "context 123k / 200k · 62%");
  assert.equal(
    contextMeter({ model: "", status: "", contextPct: 10 }).label,
    "context 0k / 0k · 10%",
  );
});

void test("plan usage: empty or pct-less map gives no text", () => {
  assert.deepEqual(planUsage({}), { text: "", className: "plan-label" });
  assert.deepEqual(planUsage({ five_hour: { status: "allowed" } }), {
    text: "",
    className: "plan-label",
  });
});

void test("plan usage: picks the highest window; unknown name passes through; input untouched", () => {
  const rl = { five_hour: { pct: 10 }, weird_window: { pct: 30.4 }, seven_day: { pct: 20 } };
  const copy = structuredClone(rl);
  const keys = Object.keys(rl);
  assert.deepEqual(planUsage(rl), { text: "plan 30% · weird_window", className: "plan-label" });
  assert.deepEqual(rl, copy);
  assert.deepEqual(Object.keys(rl), keys);
  assert.equal(planUsage({ seven_day_opus: { pct: 1 } }).text, "plan 1% · 7d opus");
});

void test("plan usage: hot and warn by status with a low pct, and by pct", () => {
  assert.equal(
    planUsage({ five_hour: { pct: 5, status: "rejected" } }).className,
    "plan-label ctx-hot",
  );
  assert.equal(
    planUsage({ five_hour: { pct: 5, status: "allowed_warning" } }).className,
    "plan-label ctx-warn",
  );
  assert.equal(planUsage({ five_hour: { pct: 80 } }).className, "plan-label ctx-hot");
  assert.equal(planUsage({ five_hour: { pct: 50 } }).className, "plan-label ctx-warn");
});

void test("usage: null when nothing was spent", () => {
  assert.equal(usageText({ cost: 0, input: 0, output: 0, cacheCreate: 0, cacheRead: 0 }), null);
});

void test("usage: text and title", () => {
  assert.deepEqual(
    usageText({ cost: 0.126, input: 1500, output: 2500, cacheCreate: 1000, cacheRead: 10000 }),
    {
      text: "$0.13 · 15.0k tok",
      title:
        "session consumption (local estimate) — in 2k · out 3k · cache write 1k · cache read 10k",
    },
  );
  assert.equal(
    usageText({ cost: 0.5, input: 0, output: 0, cacheCreate: 0, cacheRead: 0 })?.text,
    "$0.50 · 0.0k tok",
  );
});

void test("model texts: session model, topbar open/closed/never open", () => {
  assert.equal(sessionModelText({ model: "", status: "" }), "starting…");
  assert.equal(sessionModelText({ model: "opus", status: "" }), "opus");
  assert.equal(topbarModelText({ open: true, model: "opus", everOpen: true }), "opus");
  assert.equal(topbarModelText({ open: true, model: "", everOpen: true }), "connecting…");
  assert.equal(topbarModelText({ open: false, model: "opus", everOpen: true }), "disconnected");
  assert.equal(topbarModelText({ open: false, model: "opus", everOpen: false }), "connecting…");
});

void test("nextMeta: an empty status keeps the previous text", () => {
  assert.equal(nextMeta("thinking", ""), "thinking");
  assert.equal(nextMeta("thinking", null), "thinking");
  assert.equal(nextMeta("thinking", "idle"), "idle");
});
