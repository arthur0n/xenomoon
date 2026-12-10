// The hub change key (#130): a row turning stuck, or its since moving, is a change the stream pushes;
// `at` alone is not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hubChangeKey } from "./server.js";

/** @param {object} status */
const view = (status) => ({ at: "t0", rows: [{ id: "a1", state: "on", status }] });

void test("working to stuck changes the key, and so does a new since", () => {
  const working = hubChangeKey(view({ state: "working", at: "t1" }));
  const stuck = hubChangeKey(view({ state: "stuck", since: "2026-12-09T21:05:00Z", at: "t2" }));
  const later = hubChangeKey(view({ state: "stuck", since: "2026-12-09T21:20:00Z", at: "t2" }));
  assert.notEqual(working, stuck);
  assert.notEqual(stuck, later);
});

void test("only at moving keeps the key", () => {
  const a = hubChangeKey(view({ state: "stuck", since: "2026-12-09T21:05:00Z", at: "t1" }));
  const b = hubChangeKey({
    ...view({ state: "stuck", since: "2026-12-09T21:05:00Z", at: "t9" }),
    at: "t8",
  });
  assert.equal(a, b);
});
