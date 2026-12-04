import { test } from "node:test";
import assert from "node:assert/strict";
import { newestDateTag, hermesLine, codexLine } from "./check-deps-tools.js";

const LS_REMOTE = ["v2026.9.7", "v2026.9.24", "v2026.9.14", "v0.17.0"]
  .map((t) => `abc123\trefs/tags/${t}`)
  .join("\n");
const ok = (/** @type {string} */ out) => () => ({ out });
const here = import.meta.dirname;

test("newestDateTag orders date tags by number, not text (9.24 beats 9.7)", () => {
  assert.equal(newestDateTag(LS_REMOTE), "2026.9.24");
});

test("hermesLine: newer available, then up to date", () => {
  const old = hermesLine(ok(LS_REMOTE), () => ({ date: "2026.9.7" }), here);
  assert.match(old, /installed 2026\.9\.7 · newest 2026\.9\.24 · newer available/);
  const cur = hermesLine(ok(LS_REMOTE), () => ({ date: "2026.9.24" }), here);
  assert.match(cur, /up to date/);
});

test("codexLine compares per part: 0.157.0 < 0.174.0, and 0.174.0 is up to date", () => {
  const inst = (/** @type {string} */ version) => () => ({ status: 0, version });
  assert.match(codexLine(ok("0.174.0\n"), inst("0.157.0")), /newer available/);
  assert.match(codexLine(ok("0.174.0\n"), inst("0.174.0")), /up to date/);
});

test("codexLine: an installed pre-release is older than the same stable, newer than the stable before", () => {
  const inst = (/** @type {string} */ version) => () => ({ status: 0, version });
  assert.match(codexLine(ok("0.174.0\n"), inst("0.174.0-alpha.1")), /newer available/);
  assert.match(codexLine(ok("0.174.0\n"), inst("0.175.0-alpha.1")), /up to date/);
});

test("a version that is not numeric dotted parts prints not checked", () => {
  const inst = (/** @type {string} */ version) => () => ({ status: 0, version });
  assert.match(codexLine(ok("0.174.0\n"), inst("v0.1")), /not checked: version "v0\.1"/);
  assert.match(codexLine(ok("beta\n"), inst("0.174.0")), /not checked: version "beta"/);
  assert.match(codexLine(ok("1.0.0+b\n"), inst("1.0.0-rc.1")), /newer available/);
});

test("a failed call or a missing command prints not checked", () => {
  const fail = () => ({ error: "npm timed out after 15s" });
  assert.match(
    codexLine(fail, () => ({ status: 0, version: "0.157.0" })),
    /not checked: npm timed out/,
  );
  assert.match(
    codexLine(fail, () => ({ status: null, version: undefined })),
    /not checked: codex not found/,
  );
  assert.match(
    hermesLine(fail, () => ({ date: "2026.9.7" }), here),
    /not checked: npm timed out/,
  );
  assert.match(
    hermesLine(fail, () => ({ date: "2026.9.7" }), "/no/such/clone"),
    /no clone at/,
  );
});
