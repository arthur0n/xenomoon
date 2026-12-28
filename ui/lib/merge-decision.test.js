import { test } from "node:test";
import assert from "node:assert/strict";
import {
  RECEIPT_MARKER,
  decideMerge,
  REVIEW_WAY_OUT,
  formatReviewReceipt,
  newestReceiptOf,
  parseReviewReceipt,
} from "./merge-decision.js";

const HEAD = "a".repeat(40);
const OLD = "b".repeat(40);
/** @typedef {import("./ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @param {object} w */
const ways = (w) => /** @type {WaysOfWorking} */ (/** @type {unknown} */ (w));
const PIM = ways({ way: "pr-into-main", main: "main" });
const PID = ways({ way: "pr-into-develop", main: "main", develop: "develop" });
const zero = { p0: 0, p1: 0, p2: 0, p3: 0 };
/** @param {string} sha @param {Partial<typeof zero>} [c] */
const receipt = (sha, c = {}) => {
  const counts = { ...zero, ...c };
  return formatReviewReceipt({
    sha,
    verdict: counts.p0 + counts.p1 === 0 ? "pass" : "fix",
    counts,
  });
};
/** The decision, typed wide so a test reads `code` on either result.
 * @param {Record<string, unknown>} over
 * @returns {{ allow: boolean, sha: string | null, reason: string, code?: string }} */
const decide = (over) =>
  decideMerge(
    /** @type {Parameters<typeof decideMerge>[0]} */ ({
      howFar: "merged",
      headSha: HEAD,
      comments: [receipt(HEAD)],
      ways: PIM,
      ...over,
    }),
  );

test("allow: How far merged + a pass receipt for the head → allow, pinned to the reviewed SHA", () => {
  assert.deepEqual(decide({}), { allow: true, sha: HEAD, reason: "" });
  // a framework PR (no way of working) follows the same rule; an upper-case head is normalised
  const fw = decide({ ways: null, headSha: HEAD.toUpperCase(), howFar: "live" });
  assert.deepEqual(fw, { allow: true, sha: HEAD, reason: "" });
});

test("deny how-far: a stop before the merge, and no / unreadable How far line, deny with the line's words", () => {
  for (const [howFar, words] of [
    ["pr", 'has "How far: pull request opened"'],
    ["none", 'has no "How far" line'],
    ["unclear", "line cannot be read"],
  ]) {
    const r = decide({ howFar });
    assert.equal(r.allow, false, howFar);
    assert.equal(r.code, "how-far");
    assert.equal(r.sha, null);
    assert.ok(r.reason.includes(String(words)), r.reason);
    assert.match(r.reason, /stops before this merge.*only the owner raises/);
  }
});

test("deny how-far: merged stops before the develop → main merge; merged-main allows it", () => {
  const r = decide({ ways: PID, move: "merge-main" });
  assert.equal(r.code, "how-far");
  assert.equal(decide({ ways: PID, move: "merge-main", howFar: "merged-main" }).allow, true);
});

test("deny no-review: no receipt, or only human comments without the marker line", () => {
  const human = `- head: ${HEAD}\n- verdict: pass\n- findings: P0 0 · P1 0 · P2 0 · P3 0`;
  for (const comments of [[], ["LGTM", human]]) {
    const r = decide({ comments });
    assert.equal(r.code, "no-review");
    assert.equal(r.reason, `No PR review receipt is on this pull request. ${REVIEW_WAY_OUT}`);
    assert.match(REVIEW_WAY_OUT, /^In a project session, call the publish tool \(mcp__ui__publish\) with the issue\. Otherwise, run the codex tool with kind "pr-review", the issue and cwd, then merge\.$/); // prettier-ignore
  }
});

test("deny stale-review: the only receipt is for an older SHA", () => {
  const r = decide({ comments: [receipt(OLD)] });
  assert.equal(r.allow, false);
  assert.equal(r.code, "stale-review");
  assert.match(r.reason, /another commit, not the PR's head aaaaaaaaaaaa.*again on the head/);
  assert.ok(r.reason.endsWith(REVIEW_WAY_OUT), r.reason);
});

test("deny serious-findings: the head's receipt has P0/P1 → back to Fix", () => {
  const r = decide({ comments: [receipt(HEAD, { p1: 2, p2: 1 })] });
  assert.equal(r.code, "serious-findings");
  assert.match(r.reason, /found P0 0 · P1 2\. The issue goes back to Fix/);
});

test("the newest receipt for the head wins; a pass for an older SHA does not count", () => {
  const pass = receipt(HEAD);
  const fix = receipt(HEAD, { p0: 1 });
  assert.equal(decide({ comments: [pass, fix] }).code, "serious-findings");
  assert.equal(decide({ comments: [fix, pass] }).allow, true);
  assert.equal(decide({ comments: [receipt(OLD), fix] }).code, "serious-findings");
});

test("deny input (fail closed): missing or malformed head SHA, comments not a list, unknown move", () => {
  for (const over of [
    { headSha: undefined },
    { headSha: "abc123" },
    { comments: null },
    { comments: "text" },
    { move: "push" },
  ]) {
    const r = decide(over);
    assert.equal(r.allow, false, JSON.stringify(over));
    assert.equal(r.code, "input");
    assert.match(r.reason, /could not read its input.*retry/);
  }
});

test("receipt round trip: format → parse returns the same receipt; marker is the first line", () => {
  const r = /** @type {const} */ ({
    sha: OLD,
    verdict: "fix",
    counts: { p0: 1, p1: 0, p2: 3, p3: 4 },
  });
  const body = formatReviewReceipt(r);
  assert.equal(body.split("\n")[0], RECEIPT_MARKER);
  assert.deepEqual(parseReviewReceipt(body), r);
  assert.deepEqual(parseReviewReceipt(body.replace(/\n/g, "\r\n")), r);
});

test("reviewer line (#272): only when given; kept by the parser; a receipt without it stays valid; the merge reads both", () => {
  const r = /** @type {const} */ ({ sha: HEAD, verdict: "pass", counts: zero, reviewer: "Claude claude-fable-5-2" }); // prettier-ignore
  const body = formatReviewReceipt(r);
  assert.match(body, /^- reviewer: Claude claude-fable-5-2$/m);
  assert.deepEqual(parseReviewReceipt(body), r);
  assert.doesNotMatch(receipt(HEAD), /reviewer/);
  assert.equal("reviewer" in (parseReviewReceipt(receipt(HEAD)) ?? {}), false, "no line: Codex");
  assert.equal(decideMerge({ howFar: "merged", headSha: HEAD, comments: [body] }).allow, true);
  assert.equal(parseReviewReceipt(`${body}\n- reviewer: Codex`), null, "two reviewer lines fail closed"); // prettier-ignore
  for (const reviewer of ["", " x", "a\nb"])
    assert.throws(() => formatReviewReceipt({ sha: HEAD, verdict: "pass", counts: zero, reviewer }), JSON.stringify(reviewer)); // prettier-ignore
});

test("receipt title (#272, F17): names Codex, or the Claude reviewer, on every verdict; marker and parse unchanged", () => {
  const who = "Claude claude-opus-5-6";
  const P1 = { ...zero, p1: 1 };
  /** @type {[import("./merge-decision.js").ReviewVerdict, typeof zero][]} */
  const cases = [["pass", zero], ["fix", P1], ["accepted", P1], ["rejected", P1], ["declined", P1]]; // prettier-ignore
  for (const [verdict, counts] of cases) {
    const claude = formatReviewReceipt({ sha: HEAD, verdict, counts, reviewer: who }).split("\n");
    const codex = formatReviewReceipt({ sha: HEAD, verdict, counts }).split("\n");
    assert.equal(claude[0], RECEIPT_MARKER, verdict);
    assert.ok(claude[1]?.includes(`${who} PR review`), `${verdict}: ${claude[1]}`);
    assert.doesNotMatch(claude[1] ?? "", /Codex/, verdict);
    assert.ok(codex[1]?.includes("Codex PR review"), `${verdict}: ${codex[1]}`);
    assert.equal(parseReviewReceipt(claude.join("\n"))?.reviewer, who, verdict);
  }
});

test("receipt parse/format refuse what is not a receipt (fail closed)", () => {
  const good = receipt(HEAD);
  for (const bad of [
    null,
    `quoted:\n${good}`,
    good.replace("verdict: pass", "verdict: fix"),
    `${good}\n- head: ${OLD}`,
    good.replace(HEAD, "xyz"),
  ]) {
    assert.equal(parseReviewReceipt(bad), null, String(bad));
  }
  assert.throws(() =>
    formatReviewReceipt(
      /** @type {any} */ ({ sha: HEAD, verdict: "pass", counts: { ...zero, p0: 1 } }),
    ),
  );
  assert.throws(() =>
    formatReviewReceipt(/** @type {any} */ ({ sha: "short", verdict: "pass", counts: zero })),
  );
});

test("accepted receipt (#164): round trip with the counts of the accepted review; its own first text line; never on zero P0/P1", () => {
  const r = /** @type {const} */ ({ sha: HEAD, verdict: "accepted", counts: { ...zero, p1: 2, p3: 1 } }); // prettier-ignore
  const body = formatReviewReceipt(r);
  const lines = body.split("\n");
  assert.equal(lines[0], RECEIPT_MARKER);
  assert.match(lines[1] ?? "", /^The owner accepted these findings/);
  assert.deepEqual(parseReviewReceipt(body), r);
  assert.equal(parseReviewReceipt(receipt(HEAD).replace("verdict: pass", "verdict: accepted")), null); // prettier-ignore
  assert.throws(() => formatReviewReceipt({ sha: HEAD, verdict: "accepted", counts: zero }));
});

test("accepted receipt (#164): the newest receipt of the head decides; accepted allows, a newer fix denies", () => {
  const fix = receipt(HEAD, { p0: 1 });
  const accepted = formatReviewReceipt({ sha: HEAD, verdict: "accepted", counts: { ...zero, p0: 1 } }); // prettier-ignore
  assert.deepEqual(decide({ comments: [fix, accepted] }), { allow: true, sha: HEAD, reason: "" });
  const again = decide({ comments: [fix, accepted, fix] });
  assert.equal(again.allow, false);
  assert.equal(again.code, "serious-findings");
  // an acceptance of another commit does not reach this head
  const old = formatReviewReceipt({ sha: OLD, verdict: "accepted", counts: { ...zero, p0: 1 } });
  assert.equal(decide({ comments: [old] }).code, "stale-review");
});

test("rejected receipt (#162): round trip with the counts and the rejected ids; never on zero P0/P1", () => {
  const r = /** @type {const} */ ({ sha: HEAD, verdict: "rejected", counts: { ...zero, p0: 1, p1: 1 } }); // prettier-ignore
  const body = formatReviewReceipt(r, { rejected: ["F1", "F2"] });
  const lines = body.split("\n");
  assert.equal(lines[0], RECEIPT_MARKER);
  assert.match(lines[1] ?? "", /^Every P0\/P1 finding .* was rejected/);
  assert.equal(lines.at(-1), "- rejected: F1, F2");
  assert.deepEqual(parseReviewReceipt(body), r);
  assert.equal(parseReviewReceipt(receipt(HEAD).replace("verdict: pass", "verdict: rejected")), null); // prettier-ignore
  assert.throws(() => formatReviewReceipt({ sha: HEAD, verdict: "rejected", counts: zero }));
});

test("rejected receipt (#162): allows the merge of its own head only; a newer fix denies", () => {
  const fix = receipt(HEAD, { p1: 1 });
  const rejected = formatReviewReceipt({ sha: HEAD, verdict: "rejected", counts: { ...zero, p1: 1 } }); // prettier-ignore
  assert.deepEqual(decide({ comments: [fix, rejected] }), { allow: true, sha: HEAD, reason: "" });
  assert.equal(decide({ comments: [fix, rejected, fix] }).code, "serious-findings");
  const old = formatReviewReceipt({ sha: OLD, verdict: "rejected", counts: { ...zero, p1: 1 } });
  assert.equal(decide({ comments: [old] }).code, "stale-review");
});

test("declined receipt (#189): round trip with the counts of the declined review; newestReceiptOf reads it; never on zero P0/P1", () => {
  const r = /** @type {const} */ ({ sha: HEAD, verdict: "declined", counts: { ...zero, p1: 2 } }); // prettier-ignore
  const body = formatReviewReceipt(r);
  assert.equal(body.split("\n")[0], RECEIPT_MARKER);
  assert.match(body.split("\n")[1] ?? "", /^The owner declined the merge/);
  assert.deepEqual(parseReviewReceipt(body), r);
  assert.deepEqual(newestReceiptOf([receipt(HEAD, { p1: 2 }), body], HEAD), r);
  assert.throws(() => formatReviewReceipt({ sha: HEAD, verdict: "declined", counts: zero }));
});

test("declined receipt (#189): decideMerge refuses its head; a newer accepted of that head allows again", () => {
  const fix = receipt(HEAD, { p1: 1 });
  const declined = formatReviewReceipt({ sha: HEAD, verdict: "declined", counts: { ...zero, p1: 1 } }); // prettier-ignore
  const accepted = formatReviewReceipt({ sha: HEAD, verdict: "accepted", counts: { ...zero, p1: 1 } }); // prettier-ignore
  const no = decide({ comments: [fix, declined], ways: PID, howFar: "merged-main", move: "merge-main" }); // prettier-ignore
  assert.equal(no.allow, false);
  assert.equal(no.code, "declined");
  assert.deepEqual(decide({ comments: [fix, declined, accepted] }), { allow: true, sha: HEAD, reason: "" }); // prettier-ignore
  assert.equal(decide({ comments: [fix, accepted, declined] }).code, "declined");
});

test("declined receipt (#189): a later pass, fix or rejected of the same head does not clear it; only a later accepted does; another head's decline touches nothing", () => {
  const P1 = { ...zero, p1: 1 };
  const declined = formatReviewReceipt({ sha: HEAD, verdict: "declined", counts: P1 });
  const rejected = formatReviewReceipt({ sha: HEAD, verdict: "rejected", counts: P1 });
  const accepted = formatReviewReceipt({ sha: HEAD, verdict: "accepted", counts: P1 });
  const main = { ways: PID, howFar: "merged-main", move: "merge-main" };
  for (const later of [receipt(HEAD), receipt(HEAD, { p1: 1 }), rejected]) {
    assert.equal(newestReceiptOf([declined, later], HEAD)?.verdict, "declined");
    const no = decide({ ...main, comments: [declined, later] });
    assert.deepEqual({ allow: no.allow, code: no.code }, { allow: false, code: "declined" });
  }
  assert.equal(decide({ ...main, comments: [declined, receipt(HEAD), accepted] }).allow, true);
  assert.equal(decide({ ...main, comments: [declined, accepted, receipt(HEAD, { p1: 1 })] }).code, "serious-findings"); // prettier-ignore
  const other = formatReviewReceipt({ sha: OLD, verdict: "declined", counts: P1 });
  assert.equal(decide({ ...main, comments: [other, receipt(HEAD)] }).allow, true);
  assert.equal(newestReceiptOf([other, receipt(HEAD)], HEAD)?.verdict, "pass");
});
