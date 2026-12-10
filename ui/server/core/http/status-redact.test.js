// The status redaction rule (#60/#92): conversation text leaves only for a request without Origin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { redactFor } from "./status-redact.js";

const PAYLOAD = { state: "working", lastLine: "All green.", activity: "Bash npm test" };

test("a request with an Origin gets no lastLine and no activity; one without keeps both", () => {
  for (const origin of ["http://evil.example", ""]) {
    const out = /** @type {Record<string, unknown>} */ (redactFor({ origin }, PAYLOAD));
    assert.deepEqual(out, { state: "working" }, `origin ${JSON.stringify(origin)}`);
  }
  assert.deepEqual(redactFor({}, PAYLOAD), PAYLOAD);
});
