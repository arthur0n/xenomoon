// #198: a sentToFix made from a review of one repo is a re-check only for a review in that repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { move } from "../features/tasks/flow-machine.js";
import { recheckPin, sentToFixFor } from "./codex-tool.pr-recheck.js";

const OLD = "b".repeat(40);
const HEAD = "a".repeat(40);
const TEXT = "## [P1] A hole\n- what: it breaks.\n\nTOTAL: 1 findings (0 P0, 1 P1, 0 P2, 0 P3)";
const REVIEW = {
  head: OLD,
  counts: { p0: 0, p1: 1, p2: 0, p3: 0 },
  text: TEXT,
  repo: "alpha-site",
};

test("publish → fix keeps the review's repo on sentToFix", () => {
  const r = move({ issue: "1", at: "publish", triage: 0, fix: 0, review: REVIEW }, "fix");
  assert.equal(r.state?.sentToFix?.repo, "alpha-site");
});

test("sentToFix of B's review: a re-check asked for A gets none, for B the pin; no repo on both as today", () => {
  const sent = { head: OLD, findings: TEXT, repo: "alpha-site" };
  assert.deepEqual(recheckPin(sentToFixFor(sent, "alpha-app"), HEAD), {});
  assert.deepEqual(recheckPin(sentToFixFor(sent, undefined), HEAD), {});
  assert.equal(recheckPin(sentToFixFor(sent, "alpha-site"), HEAD).recheck?.from, OLD);
  const old = { head: OLD, findings: TEXT };
  assert.equal(sentToFixFor(old, undefined), old);
  assert.equal(sentToFixFor(old, "alpha-app"), undefined);
});
