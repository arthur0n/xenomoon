// The proof record's notRun field (#237): what a "works" proof closed offline did not run.
// Pure functions only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRecord, renderRecord } from "./issue-kinds.js";

/** @param {Record<string, unknown>} f @param {RegExp} rx */
function refusedWith(f, rx) {
  const r = checkRecord("proof", f, { issue: 1 });
  assert.equal(Object.keys(r).join(), "error", JSON.stringify(f));
  assert.match(r.error ?? "", rx, JSON.stringify(f));
}

test("proof: notRun (what an offline close did not run) is taken only with result works", () => {
  const ev = { step: "s", expected: "e", shown: "x" };
  const notRun = "the hub on an installed project: no install here";
  const works = { result: "works", ...ev, notRun };
  assert.deepEqual(checkRecord("proof", works, { issue: 1 }), {});
  assert.match(renderRecord("proof", works, { issue: 1 }), /\n- \*\*Not run:\*\* the hub on an/);
  refusedWith({ result: "failed", ...ev, notRun }, /result "failed" takes no notRun/);
  refusedWith(
    { result: "setup not ready", ...ev, missing: "m", notRun },
    /result "setup not ready" takes no notRun/,
  );
  refusedWith({ result: "none", notRun }, /result "none" takes no notRun/);
});
