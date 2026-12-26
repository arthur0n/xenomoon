import { test } from "node:test";
import assert from "node:assert/strict";
import { projectChangeKey } from "./status-stream.js";

/** A view with one session entry. @param {Record<string, unknown>} [patch] */
const viewOf = (patch = {}) => ({
  state: "working",
  sessions: 1,
  sessionList: [{ key: "k1", id: "s1", state: "working", lastLine: "hi", ...patch }],
});

// #271: the issues a session holds are part of its change key, so a flow moved away is pushed.
test("change key: an issues-only change gives a new key; no change gives the same key", () => {
  assert.notEqual(projectChangeKey(viewOf({ issues: [12] })), projectChangeKey(viewOf({ issues: [12, 14] }))); // prettier-ignore
  assert.notEqual(projectChangeKey(viewOf({ issues: [12] })), projectChangeKey(viewOf()));
  assert.equal(projectChangeKey(viewOf({ issues: [12] })), projectChangeKey(viewOf({ issues: [12] }))); // prettier-ignore
});

test("change key: a session with no issues field keeps the key it gave before #271", () => {
  const before = JSON.stringify([
    "working",
    1,
    undefined,
    undefined,
    undefined,
    undefined,
    [["k1", "s1", "working", "hi", undefined, undefined]],
    undefined,
    undefined,
    undefined,
    [],
  ]);
  assert.equal(projectChangeKey(viewOf()), before);
});
