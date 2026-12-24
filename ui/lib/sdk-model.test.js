// The short name opus is sent to the SDK as its full id; every other name passes through.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sdkModel } from "./sdk-model.js";

void test("opus is sent as claude-opus-5-6; other names and full ids pass through", () => {
  assert.equal(sdkModel("opus"), "claude-opus-5-6");
  assert.equal(sdkModel("sonnet"), "sonnet");
  assert.equal(sdkModel("fable"), "fable");
  assert.equal(sdkModel("claude-opus-5-5"), "claude-opus-5-5");
  assert.equal(sdkModel("toString"), "toString");
});
