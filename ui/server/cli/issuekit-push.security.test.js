// #255: the security review of exactly the pushed commit, at push-check (pushGateVerdict) and at
// the push gate of an agent (pushContractStops → pushDecision). Injected reads only: no git, no gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { pushContractStops, pushGateVerdict } from "./issuekit-push.js";
import { PUSH_AGENT, SECURITY_PUSH_DENY, pushDecision } from "../../lib/consequential.js";

/** @typedef {import("./issuekit-push.js").PushFacts} PushFacts */
const DOCTRINE = /** @type {const} */ ({ model: "pr-into-main", prod: "main", dev: "main", worktrees: true }); // prettier-ignore

/** Green facts of a work-branch push with no issue. @param {Partial<PushFacts>} over @returns {PushFacts} */
const facts = (over = {}) => ({
  ...{ branch: "fix/42-x", current: "fix/42-x", remote: "origin", upstream: "origin/fix/42-x" },
  ...{ setUpstream: false, dirty: [], ahead: 1, behind: 0, tip: "c".repeat(40), rangeError: null },
  commits: [{ sha: "abc1234", subject: "fix: thing" }],
  issues: [],
  checks: { kind: "pr", pr: 7, failed: [], pending: [], hard: [], headSha: "", headRel: "unknown", detail: "PR #7" }, // prettier-ignore
  ...{ doctrine: DOCTRINE, reaches: false },
  ...over,
});

const STOP =
  "security review: commit abc1234 is not reviewed. Run `issuekit security-review fix/42-x`";

test("security review (#255): its stop is a push-check STOP, its note a FLAG; none keeps today's verdict", () => {
  assert.deepEqual(pushGateVerdict(facts()).stops, []);
  assert.deepEqual(pushGateVerdict(facts({ security: { stop: STOP, note: "" } })).stops, [STOP]);
  const v = pushGateVerdict(facts({ security: { stop: "", note: "security review of abc1234: 1 low (no stop)" } })); // prettier-ignore
  assert.deepEqual(v.stops, []);
  assert.ok(v.flags.includes("security review of abc1234: 1 low (no stop)"));
});

test("security review (#255): pushContractStops reads it for the pushed branch, keeps it when a later read fails, skips a push that sends nothing; pushDecision denies it under its own heading", () => {
  /** @type {string[]} */ const asked = [];
  /** @param {{ sha: string, subject: string }[]} commits @param {boolean} [noRepo] */
  const io = (commits, noRepo = false) => ({
    remoteOf: () => null,
    commits: () => commits,
    repos: () => {
      if (noRepo) throw new Error("No repo");
      return /** @type {const} */ ({ code: "o/r", issues: "o/r", form: "hash" });
    },
    issue: () => assert.fail("no issue is read when the repo read fails"),
    security: (/** @type {string} */ remote, /** @type {string} */ branch) => {
      asked.push(`${remote} ${branch}`);
      return STOP;
    },
  });
  const one = [{ sha: "abc1234", subject: "fix: thing (#42)" }];
  const c = pushContractStops("git push origin fix/42-x", "/x", DOCTRINE, false, io(one, true));
  assert.deepEqual(c.security, [STOP]);
  assert.equal(c.unreadable.length, 1);
  assert.deepEqual(asked, ["origin fix/42-x"]);
  assert.deepEqual(pushContractStops("git push origin fix/42-x", "/x", DOCTRINE, false, io([])).security, []); // prettier-ignore
  assert.equal(asked.length, 1);
  for (const d of [
    pushDecision(PUSH_AGENT, true, "allow", false, [], [], c.security),
    pushDecision(null, true, "allow", false, [], [], c.security),
  ]) {
    assert.equal(d.verdict, "deny");
    assert.ok(d.message.startsWith(SECURITY_PUSH_DENY));
    assert.ok(d.message.endsWith(STOP));
    assert.doesNotMatch(d.message, /How far/);
  }
  const shape = pushContractStops("git push --all", "/x", DOCTRINE, false, io(one));
  assert.match(shape.unreadable[0] ?? "", /nor their security review checked/);
});
