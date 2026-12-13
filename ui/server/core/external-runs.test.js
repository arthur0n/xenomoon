// The external-run register (#168): a start counts until its end, an end is idempotent, and a
// tracked run ends when its promise settles, also on a rejection.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startExternalRun, trackExternalRun, externalRunCount } from "./external-runs.js";

test("a started run counts until its end; a second end changes nothing", () => {
  const base = externalRunCount();
  const end = startExternalRun("kimi");
  const other = startExternalRun("hermes");
  assert.equal(externalRunCount(), base + 2);
  end();
  end();
  assert.equal(externalRunCount(), base + 1);
  other();
  assert.equal(externalRunCount(), base);
});

test("a tracked run ends when it resolves and when it rejects", async () => {
  const base = externalRunCount();
  const ok = trackExternalRun("hermes", Promise.resolve(7));
  const bad = trackExternalRun("kimi", Promise.reject(new Error("no")));
  assert.equal(externalRunCount(), base + 2);
  assert.equal(await ok, 7);
  await assert.rejects(bad, /no/);
  assert.equal(externalRunCount(), base);
});
