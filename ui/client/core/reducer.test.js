// The browser fold of a "design" message (#113, plan row 5): one approval card per id, a replay of
// the same id after a reconnect leaves one, and a form card with another id is not disturbed. The
// reducer is pure and DOM-free: called directly on a state.
import { test } from "node:test";
import assert from "node:assert/strict";
import { reduce } from "./reducer.js";
import { initialState } from "./store.js";

/** @typedef {import("../../lib/types.js").ServerMsg} ServerMsg */

/** @param {string} id @returns {ServerMsg} */
const designMsg = (id) =>
  /** @type {ServerMsg} */ (
    /** @type {unknown} */ ({ type: "design", id, agent: "main", input: {} })
  );
/** @param {string} id @returns {ServerMsg} */
const formMsg = (id) =>
  /** @type {ServerMsg} */ (
    /** @type {unknown} */ ({ type: "form", id, agent: "main", input: { title: "t" } })
  );

void test("a design message adds one approval with kind design", () => {
  const s = reduce(initialState(), designMsg("d1"));
  assert.equal(s.approvals.length, 1);
  assert.equal(s.approvals[0]?.id, "d1");
  assert.equal(s.approvals[0]?.kind, "design");
});

void test("the same design id a second time (replay after reconnect) leaves one", () => {
  const once = reduce(initialState(), designMsg("d1"));
  const twice = reduce(once, designMsg("d1"));
  assert.equal(twice.approvals.length, 1);
  assert.equal(twice, once);
});

void test("a design message does not disturb a form approval with another id", () => {
  const withForm = reduce(initialState(), formMsg("f1"));
  const both = reduce(withForm, designMsg("d1"));
  assert.equal(both.approvals.length, 2);
  assert.deepEqual(
    both.approvals.map((a) => [a.id, a.kind]),
    [
      ["f1", "form"],
      ["d1", "design"],
    ],
  );
  assert.equal(both.approvals[0], withForm.approvals[0]);
});
