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

const WITH_LIST = {
  ...PAYLOAD,
  sessionList: [
    { key: "a", id: "sdk-a", state: "waiting", lastLine: "TEXT-ONE", waiting: "TEXT-CARD" },
    { key: "b", id: null, state: "working", lastLine: "TEXT-TWO", activity: "TEXT-ACT" },
  ],
};

test("sessionList entries lose lastLine, activity and waiting for any Origin; key, id, state stay", () => {
  for (const origin of ["http://evil.example", ""]) {
    const out = redactFor({ origin }, WITH_LIST);
    assert.deepEqual(out, {
      state: "working",
      sessionList: [
        { key: "a", id: "sdk-a", state: "waiting" },
        { key: "b", id: null, state: "working" },
      ],
    });
    const wire = JSON.stringify(out);
    for (const text of [
      "TEXT-ONE",
      "TEXT-CARD",
      "TEXT-TWO",
      "TEXT-ACT",
      "All green.",
      "npm test",
    ]) {
      assert.equal(wire.includes(text), false, `${text} must not leave for origin ${origin}`);
    }
  }
});

test("without an Origin the sessionList is returned whole", () => {
  assert.deepEqual(redactFor({}, WITH_LIST), WITH_LIST);
});

// #216: an alert's text is the owner's question or to-do; a cross-origin reader gets its key only.
const WITH_ALERTS = {
  state: "idle",
  alerts: [
    { key: "q:t1", kind: "question", text: "TEXT-Q" },
    { key: "todo:t2", kind: "todo", text: "TEXT-TODO" },
  ],
};

test("alerts keep only their key for any Origin; without one they are returned whole", () => {
  for (const origin of ["http://evil.example", ""]) {
    assert.deepEqual(redactFor({ origin }, WITH_ALERTS), {
      state: "idle",
      alerts: [{ key: "q:t1" }, { key: "todo:t2" }],
    });
  }
  assert.deepEqual(redactFor({}, WITH_ALERTS), WITH_ALERTS);
});
