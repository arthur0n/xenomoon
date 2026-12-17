// refusedOrConflict (#201): only a conflict BLOCKER on stderr is repair; it is looked for in the
// whole stderr, clipped only for what is shown, so a long refusal never hides a conflict. prOf
// (#189): a merged pull request counts only at the wanted commit.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CONFLICT_STOP_TAIL, conflictBlocker, conflictBlockerPr } from "../cli/issuekit-plumb.js";
import { TEXT_CAP, io, refusedOrConflict } from "./publish-parts.io.js";
import { HEAD, OLD, prRow } from "./publish-parts.fixture.js";

/** prOf over a gh that lists `rows`. @param {import("./publish-parts.io.js").RunOut} rows */
const prOfOver = (rows) => io(async () => rows).prOf;

test("prOf (#189): a merged pull request of another head is never returned; one at the wanted head is; an open one always", async () => {
  assert.equal(await prOfOver(prRow("MERGED", OLD))("b", "/w", undefined, undefined, HEAD), null);
  assert.equal(await prOfOver(prRow("MERGED", OLD))("b", "/w"), null, "no wanted commit: no merged one"); // prettier-ignore
  assert.deepEqual(await prOfOver(prRow("MERGED", HEAD))("b", "/w", undefined, undefined, HEAD.toUpperCase()), { pr: 7, head: HEAD, prState: "MERGED" }); // prettier-ignore
  assert.deepEqual(await prOfOver(prRow("OPEN", OLD, 8))("b", "/w", undefined, undefined, HEAD), { pr: 8, head: OLD, prState: "OPEN" }); // prettier-ignore
});

test("a conflict blocker past TEXT_CAP characters of the refusal is still a repair, its text clipped", () => {
  const long = `STOP ✗ — 61 blocker(s):\n${"  • ci: FAILURE on a check with a long name\n".repeat(60)}  • ${conflictBlocker(7)} on PR #7 — the developer resolves it in a worktree; not the push lane`; // prettier-ignore
  assert.ok(long.indexOf("mergeable=CONFLICTING") > TEXT_CAP);
  const r = refusedOrConflict("push", { code: 1, stdout: "", stderr: long });
  assert.ok("repair" in r && r.repair === true, JSON.stringify(r).slice(0, 200));
  assert.match(String(r.text), /^Pull request #7 conflicts[^\n]*`issuekit pr update 7 --resolve`/);
  assert.ok(String(r.text).length <= TEXT_CAP);
});

test("a FLAG line naming an already-resolved conflict (stdout) beside a real refusal stays push-refused", () => {
  const stdout = `checks     PR #7 — ${conflictBlocker(7)}\nFLAG       ${conflictBlocker(7)} on PR #7 — the tip being pushed (abc1234) already contains origin/main, so this push resolves it`; // prettier-ignore
  const stderr =
    "STOP ✗ — 1 blocker(s); nothing to push until the owning stage clears them:\n  • no upstream for feature/x";
  assert.deepEqual(refusedOrConflict("push", { code: 1, stdout, stderr }), { blocked: "push-refused", text: stderr }); // prettier-ignore
});

test("the PR number is the blocker line's; the bare mark or a mark mid-line is no blocker", () => {
  assert.equal(conflictBlockerPr(`not green ✗ PR #9 — NOT merged:\n  ${conflictBlocker(9)}`), "9");
  assert.equal(
    conflictBlockerPr(`  • ${conflictBlocker(12)} on PR #12${CONFLICT_STOP_TAIL}`),
    "12",
  );
  assert.equal(conflictBlockerPr(`  • ${conflictBlocker(12)} on PR #12 — x`), null);
  assert.equal(conflictBlockerPr("STOP ✗ — mergeable=CONFLICTING (needs conflict resolution)"), null); // prettier-ignore
  assert.equal(conflictBlockerPr(`  • ci red — ${conflictBlocker(3)}`), null);
  assert.deepEqual(refusedOrConflict("merge", { code: 1, stdout: "x", stderr: "not green" }), { blocked: "merge-refused", text: "not green" }); // prettier-ignore
});

test("a failing check whose name is the conflict blocker text (': FAILURE' appended) is no conflict", () => {
  const stderr = `not green ✗ PR #9 — NOT merged:\n  ${conflictBlocker(5)}: FAILURE`;
  assert.equal(conflictBlockerPr(stderr), null);
  assert.deepEqual(refusedOrConflict("merge", { code: 1, stdout: "", stderr }), { blocked: "merge-refused", text: stderr }); // prettier-ignore
});
