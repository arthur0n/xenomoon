// #198: a blocked record names its repo (the workspace child); the same refusal on the same head in
// another repo is another record, and its tries never count on another repo's.
import { test } from "node:test";
import assert from "node:assert/strict";
import { blockedKey, nextTries, sameRefusal } from "./flow-blocked.js";

const HEAD = "ab12".repeat(10);
const CODE = "push-refused";
const rec = (/** @type {string | undefined} */ repo, tries = 1) => ({ key: blockedKey({ head: HEAD, code: CODE, ...(repo ? { repo } : {}) }), code: CODE, text: "t", part: "push", at: "x", tries, ...(repo ? { repo } : {}) }); // prettier-ignore

test("blockedKey: the same code on the same head in two repos gives two keys; no repo gives today's key", () => {
  const a = blockedKey({ head: HEAD, code: CODE, repo: "alpha-app" });
  const b = blockedKey({ head: HEAD, code: CODE, repo: "alpha-site" });
  assert.notEqual(a, b);
  assert.equal(blockedKey({ head: HEAD, code: CODE }), `${HEAD}:${CODE}`);
  const state = { issue: "1", at: "publish", triage: 0, fix: 0, blocked: rec("alpha-app") };
  assert.equal(sameRefusal(state, a), true);
  assert.equal(sameRefusal(state, b), false, "B's refusal is not A's unchanged refusal");
});

test("nextTries: B's refusal does not count on A's tries; same repo counts on; no repo as before", () => {
  assert.equal(nextTries(rec("alpha-app"), CODE, "alpha-site"), 1);
  assert.equal(nextTries(rec("alpha-app"), CODE, "alpha-app"), 2);
  assert.equal(nextTries(rec(undefined), CODE, "alpha-app"), 1);
  assert.equal(
    nextTries(rec(undefined, 1), CODE),
    2,
    "a no-repo record and a no-repo call: today's count",
  );
});
