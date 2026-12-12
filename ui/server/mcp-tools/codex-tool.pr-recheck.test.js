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
