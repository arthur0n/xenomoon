// The Publish re-check (#162): the prompt reads only the fix with the earlier ids, and the answer is
// judged on what is open now (earlier open + new findings under new ids). gh is a fake; no Codex.
import { test } from "node:test";
import assert from "node:assert/strict";
import { prReviewPrompt, prReviewReceipt, prReviewStart } from "./codex-tool.pr-review.js";
import { mergeRecheck, recheckPin } from "./codex-tool.pr-recheck.js";
import { parseReviewReceipt } from "../../lib/merge-decision.js";

const OLD = "a".repeat(40);
const HEAD = "b".repeat(40);
const BASE = "c".repeat(40);
/** @param {string} sev @param {string} title */
const block = (sev, title) => `## [${sev}] ${title}\n- where: app.js:3\n- what: it breaks.`;
/** @param {number} p0 @param {number} p1 @param {number} p2 */
const total = (p0, p1, p2) => `TOTAL: ${p0 + p1 + p2} findings (${p0} P0, ${p1} P1, ${p2} P2, 0 P3)`; // prettier-ignore
const EARLIER = [block("P1", "Login bypass"), block("P2", "Slow loop"), total(0, 1, 1)].join(
  "\n\n",
);
const SENT = { head: OLD, findings: EARLIER };
const PIN = { pr: 7, issue: "162", head: HEAD, base: BASE, cwd: "/w", ...recheckPin(SENT, HEAD) };

/** A fake gh: every call recorded, exit 0. */
function fakeGh() {
  /** @type {{ args: string[], input?: string }[]} */
  const calls = [];
  /** @type {import("./codex-tool.pr-review.js").PrGh} */
  const gh = (args, opts) => {
    calls.push({ args, input: opts.input });
    if (args[1] === "view")
      return { code: 0, stdout: JSON.stringify({ number: 7, headRefOid: HEAD, baseRefOid: BASE }), stderr: "" }; // prettier-ignore
    return { code: 0, stdout: "", stderr: "" };
  };
  return { gh, calls };
}

test("re-check prompt: scope is the fix sentToFix.head..head with the earlier ids, not the whole diff", () => {
  const prompt = prReviewPrompt(PIN);
  assert.ok(prompt.includes(`git diff ${OLD}..${HEAD}`), "the fix range");
  assert.ok(!prompt.includes(`${BASE}...${HEAD}`), "not the whole diff");
  assert.ok(prompt.includes("Earlier finding F1:") && prompt.includes("Earlier finding F2:"));
  assert.ok(prompt.includes("EARLIER <id>: closed") && prompt.includes("callers"));
});

test("no sentToFix (or one at the same head): the pin is today's whole-diff review", () => {
  const { gh } = fakeGh();
  const plain = prReviewStart("pr-review", { issue: 162 }, gh, "/w");
  assert.deepEqual(plain, { pr: 7, issue: "162", head: HEAD, base: BASE, cwd: "/w" });
  const same = prReviewStart("pr-review", { issue: 162, sentToFix: { head: HEAD, findings: EARLIER } }, gh, "/w"); // prettier-ignore
  assert.deepEqual(same, plain);
  const asked = /** @type {import("./codex-tool.pr-review.js").PrPin} */ (prReviewStart("pr-review", { issue: 162, sentToFix: SENT }, gh, "/w")); // prettier-ignore
  assert.equal(asked.recheck?.from, OLD);
  const prompt = prReviewPrompt(/** @type {import("./codex-tool.pr-review.js").PrPin} */ (plain));
  assert.ok(prompt.includes(`git diff ${BASE}...${HEAD}`) && !prompt.includes("EARLIER"));
});

test("re-check: every earlier finding closed and nothing new is a pass receipt for the head", () => {
  const { gh, calls } = fakeGh();
  const out = prReviewReceipt(PIN, 0, `EARLIER F1: closed\nEARLIER F2: closed\n\n${total(0, 0, 0)}\n`, gh); // prettier-ignore
  assert.equal(out.posted, true);
  assert.equal(out.verdict, "pass");
  assert.deepEqual(out.kept?.findings, []);
  assert.equal(parseReviewReceipt(calls[0]?.input ?? "")?.verdict, "pass");
});

test("re-check: one earlier open + one new → verdict fix; the new one gets a new id and both count", () => {
  const { gh } = fakeGh();
  const prose = ["EARLIER F1: open", "EARLIER F2: closed", "", block("P1", "Null deref in caller"), "", total(0, 1, 0)].join("\n"); // prettier-ignore
  const out = prReviewReceipt(PIN, 0, prose, gh);
  assert.equal(out.verdict, "fix");
  assert.deepEqual(out.counts, { p0: 0, p1: 2, p2: 0, p3: 0 });
  assert.deepEqual(out.kept?.findings.map((f) => [f.id, f.severity, f.title]), [["F1", "P1", "Login bypass"], ["F3", "P1", "Null deref in caller"]]); // prettier-ignore
  assert.match(out.kept?.text ?? "", /TOTAL: 2 findings \(0 P0, 2 P1, 0 P2, 0 P3\)$/);
});

test("re-check: a missing disposition or an unknown id is not a pass: nothing posted, no verdict", () => {
  for (const prose of [
    `EARLIER F1: closed\n\n${total(0, 0, 0)}`,
    `EARLIER F1: closed\nEARLIER F2: closed\nEARLIER F9: closed\n\n${total(0, 0, 0)}`,
  ]) {
    const { gh, calls } = fakeGh();
    const out = prReviewReceipt(PIN, 0, prose, gh);
    assert.equal(out.posted, false);
    assert.equal(out.verdict, null);
    assert.equal(calls.length, 0, "no receipt posted");
    assert.match(out.text, /re-check answer cannot be read/);
  }
  assert.ok("error" in mergeRecheck(`EARLIER F1: closed\nEARLIER F1: open\nEARLIER F2: open\n\n${total(0, 0, 0)}`, /** @type {any} */ (PIN.recheck))); // prettier-ignore
});

// Gaps 1 and 2 of #162: the saved list carries ids and rejections; a rejection that stands is not asked again.
const REJ = { kind: /** @type {const} */ ("cannot-happen"), reason: "guarded upstream", evidence: "app.js:1", head: OLD, by: "senior-analyst", at: "2026-12-11T00:00:00Z" }; // prettier-ignore
/** @param {string} id @param {"P0" | "P1" | "P2" | "P3"} severity @param {string} title @param {object} [more] */
const fnd = (id, severity, title, more = {}) => ({ id, severity, title, text: block(severity, title), ...more }); // prettier-ignore

test("re-check after a mixed batch: only the open finding is asked; the rejected one is listed once and carried with its rejection", () => {
  const list = [fnd("F1", "P1", "Login bypass", { rejection: REJ }), fnd("F2", "P1", "Race on save"), fnd("F3", "P0", "Data loss", { rejection: REJ, owner: "fix" })]; // prettier-ignore
  const pin = { pr: 7, issue: "162", head: HEAD, base: BASE, cwd: "/w", ...recheckPin({ head: OLD, findings: "unreadable", list }, HEAD) }; // prettier-ignore
  const prompt = prReviewPrompt(pin);
  assert.ok(prompt.includes("Earlier finding F2:") && prompt.includes("Earlier finding F3:"), "open and owner-sent-to-fix are asked"); // prettier-ignore
  assert.ok(!prompt.includes("Earlier finding F1:"), "the rejected P1 is not asked");
  assert.match(
    prompt,
    /Rejected earlier, with evidence: F1 \(Login bypass\)\. Write no EARLIER line/,
  );
  const { gh, calls } = fakeGh();
  const out = prReviewReceipt(pin, 0, `EARLIER F2: closed\nEARLIER F3: closed\n\n${total(0, 0, 0)}`, gh); // prettier-ignore
  assert.equal(out.verdict, "pass");
  assert.equal(parseReviewReceipt(calls[0]?.input ?? "")?.verdict, "pass");
  assert.deepEqual(
    out.kept?.findings,
    [{ ...list[0], carried: true }],
    "the rejected F1, same id, with its rejection, marked carried",
  );
  assert.deepEqual(out.kept?.counts, { p0: 0, p1: 0, p2: 0, p3: 0 });
  assert.ok("error" in mergeRecheck(`EARLIER F1: open\nEARLIER F2: closed\nEARLIER F3: closed\n\n${total(0, 0, 0)}`, /** @type {any} */ (pin.recheck)), "F1 is not an id to answer"); // prettier-ignore
});

test("an earlier open finding keeps its id across two re-check rounds (the saved list, not the text again)", () => {
  const one = /** @type {import("./codex-tool.pr-recheck.js").RecheckSet} */ (mergeRecheck(["EARLIER F1: closed", "EARLIER F2: open", "", block("P1", "New leak"), "", total(0, 1, 0)].join("\n"), /** @type {any} */ (PIN.recheck))); // prettier-ignore
  assert.deepEqual(
    one.findings.map((f) => f.id),
    ["F2", "F3"],
  );
  const NEXT = "d".repeat(40);
  const rc = recheckPin({ head: HEAD, findings: one.text, list: one.findings }, NEXT).recheck;
  assert.deepEqual(
    rc?.earlier.map((f) => f.id),
    ["F2", "F3"],
  );
  const two = /** @type {import("./codex-tool.pr-recheck.js").RecheckSet} */ (mergeRecheck(`EARLIER F2: closed\nEARLIER F3: open\n\n${total(0, 0, 0)}`, /** @type {any} */ (rc))); // prettier-ignore
  assert.deepEqual(
    two.findings.map((f) => [f.id, f.title]),
    [["F3", "New leak"]],
  );
});

test("no saved list, or a list that cannot be read: the re-check reads the ids from the text as before", () => {
  for (const list of [undefined, [], [{ id: "x" }]]) {
    const rc = recheckPin(
      /** @type {any} */ ({ head: OLD, findings: EARLIER, list }),
      HEAD,
    ).recheck;
    assert.deepEqual(rc?.earlier.map((f) => [f.id, f.title]), [["F1", "Login bypass"], ["F2", "Slow loop"]], JSON.stringify(list)); // prettier-ignore
    assert.deepEqual(rc?.rejected, []);
  }
});

test("a new finding's id comes after the rejected ones too, so a carried id is never reused", () => {
  const list = [fnd("F1", "P1", "Race on save"), fnd("F2", "P1", "Login bypass", { rejection: REJ })]; // prettier-ignore
  const rc = recheckPin({ head: OLD, findings: "", list }, HEAD).recheck;
  const out = /** @type {import("./codex-tool.pr-recheck.js").RecheckSet} */ (mergeRecheck(["EARLIER F1: closed", "", block("P1", "New leak"), "", total(0, 1, 0)].join("\n"), /** @type {any} */ (rc))); // prettier-ignore
  assert.deepEqual(
    out.findings.map((f) => f.id),
    ["F3", "F2"],
  );
  assert.deepEqual(out.counts, { p0: 0, p1: 1, p2: 0, p3: 0 });
});

test("re-check (#275): EARLIER lines are read past an extra section, only up to the first finding", () => {
  const prose = ["## Dispositions", "EARLIER F1: closed", "EARLIER F2: open", "", block("P1", "New leak"), "EARLIER F2: closed", "", "## Attack list", "1. auth", "", total(0, 1, 0)].join("\n"); // prettier-ignore
  const set = mergeRecheck(prose, /** @type {any} */ (PIN.recheck));
  assert.ok("findings" in set, "error" in set ? set.error : "");
  assert.deepEqual(set.findings.map((f) => [f.id, f.title]), [["F2", "Slow loop"], ["F3", "New leak"]]); // prettier-ignore
  assert.ok(!set.text.includes("Attack list"), set.text);
});

// #214: the finding blocks are the count; a wrong TOTAL only warns, and the warning is kept.
test("re-check: a wrong TOTAL with new blocks counts the blocks; the warning rides the RecheckSet and the receipt", () => {
  const prose = ["EARLIER F1: closed", "EARLIER F2: closed", "", block("P1", "New leak"), "", block("P0", "New loss"), "", total(0, 1, 0)].join("\n"); // prettier-ignore
  const set = /** @type {import("./codex-tool.pr-recheck.js").RecheckSet} */ (mergeRecheck(prose, /** @type {any} */ (PIN.recheck))); // prettier-ignore
  assert.deepEqual(set.counts, { p0: 1, p1: 1, p2: 0, p3: 0 });
  assert.match(set.warning ?? "", /TOTAL: 1 findings \(0 P0, 1 P1, 0 P2, 0 P3\)/);
  const { gh } = fakeGh();
  const out = prReviewReceipt(PIN, 0, prose, gh);
  assert.equal(out.posted, true);
  assert.deepEqual(out.counts, { p0: 1, p1: 1, p2: 0, p3: 0 });
  assert.equal(out.kept?.warning, set.warning);
  assert.ok(out.text.includes(set.warning ?? "?"), out.text);
});

test("whole-diff review: TOTAL 3 with 4 blocks is judged on 4 and the receipt names the warning", () => {
  const { gh, calls } = fakeGh();
  const plain = { pr: 7, issue: "162", head: HEAD, base: BASE, cwd: "/w" };
  const prose = [block("P2", "A"), block("P2", "B"), block("P2", "C"), block("P1", "D"), total(0, 0, 3)].join("\n\n"); // prettier-ignore
  const out = prReviewReceipt(plain, 0, prose, gh);
  assert.equal(out.posted, true);
  assert.equal(out.verdict, "fix");
  assert.deepEqual(out.counts, { p0: 0, p1: 1, p2: 3, p3: 0 });
  assert.equal(parseReviewReceipt(calls[0]?.input ?? "")?.verdict, "fix");
  assert.match(out.text, /TOTAL: 3 findings \(0 P0, 0 P1, 3 P2, 0 P3\)/);
});
