// readState of the weekly Mac check (#260): a state whose numbers or list are out of shape is
// unreadable, so it is a first run (never a check that is never due again).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { readState } from "./mac-check.js";

const FIRST = { nextAt: 0, tries: 0, known: [], last: null };

/** readState of a file holding `text`. @param {string} text */
function stateOf(text) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "mac-check-state-")), "state.json");
  writeFileSync(file, text);
  return readState(file);
}

test("readState: a nextAt that is not finite, tries out of range or not whole, known not all strings: a first run", () => {
  for (const text of [
    '{"nextAt":1e400,"tries":0,"known":[]}',
    '{"nextAt":-1e400,"tries":0,"known":[]}',
    '{"nextAt":5,"tries":1.5,"known":[]}',
    '{"nextAt":5,"tries":-1,"known":[]}',
    '{"nextAt":5,"tries":3,"known":[]}',
    '{"nextAt":5,"tries":0,"known":["a",1]}',
  ])
    assert.deepEqual(stateOf(text), FIRST, text);
  assert.deepEqual(stateOf('{"nextAt":5,"tries":2,"known":["a"]}'), {
    nextAt: 5,
    tries: 2,
    known: ["a"],
    last: null,
  });
});
