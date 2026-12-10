// stuckLabel (#130): the one "stuck since HH:MM" text of the hub row and the project header.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stuckLabel } from "./format.js";

void test("stuckLabel shows the hour and minute of since in the given zone, 24-hour", () => {
  assert.equal(stuckLabel("2026-12-09T21:05:00Z", "UTC"), "stuck since 21:05");
  assert.equal(stuckLabel("2026-12-09T21:05:00Z", "Asia/Kolkata"), "stuck since 02:35");
});

void test("stuckLabel without a zone uses the machine's local time", () => {
  const since = "2026-12-09T08:07:00Z";
  const local = new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(since));
  assert.equal(stuckLabel(since), `stuck since ${local}`);
});

void test("stuckLabel without a readable since is plain stuck", () => {
  assert.equal(stuckLabel(undefined), "stuck");
  assert.equal(stuckLabel("not a time"), "stuck");
});
