// Tests for the mode select's rules (mode-view.js): only the confirmed policy shows; closed disables.
import { test } from "node:test";
import assert from "node:assert/strict";
import { modeView, pickMessage, RECONNECTING_TITLE } from "./mode-view.js";

void test("open: the store's policy shows, enabled, no title", () => {
  for (const policy of ["ask", "edits", "all"]) {
    assert.deepEqual(modeView({ policy, open: true }), {
      value: policy,
      disabled: false,
      title: undefined,
    });
  }
});

void test("an unknown policy shows ask", () => {
  assert.equal(modeView({ policy: "bogus", open: true }).value, "ask");
});

void test("closed: disabled with the reconnecting title, still the store's policy", () => {
  assert.deepEqual(modeView({ policy: "all", open: false }), {
    value: "all",
    disabled: true,
    title: RECONNECTING_TITLE,
  });
});

void test("a pick sends the policy message; a value outside the three sends nothing", () => {
  assert.deepEqual(pickMessage("edits"), { type: "policy", value: "edits" });
  assert.equal(pickMessage("bogus"), null);
});
