// feature-port: core reads the features it was handed, and refuses loudly before any hand-over (#154).
import { test } from "node:test";
import assert from "node:assert/strict";
import { features, useFeatures } from "./feature-port.js";

/** @typedef {import("./feature-port.js").Features} Features */

// Assumes module state is empty at the start: node runs each test file in its own process.
test("features() before any hand-over throws and names installFeatures and its file", () => {
  assert.throws(
    () => features(),
    (/** @type {Error} */ err) => {
      assert.match(err.message, /installFeatures/);
      assert.match(err.message, /ui\/server\/start\/install-features\.js/);
      return true;
    },
  );
});

test("features() returns what useFeatures was given; a second hand-over replaces the first", () => {
  const a = /** @type {Features} */ (/** @type {unknown} */ ({ name: "a" }));
  const b = /** @type {Features} */ (/** @type {unknown} */ ({ name: "b" }));
  useFeatures(a);
  assert.equal(features(), a);
  useFeatures(b);
  assert.equal(features(), b);
});
