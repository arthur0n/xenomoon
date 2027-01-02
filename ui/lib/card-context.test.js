// contextRefusal (#230): a card without what it is about, why now, or an option's meaning is
// refused, and the refusal names the missing part; so is an option without a good upside and
// downside (#350); a complete card passes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { contextRefusal, tradeOffProblems } from "./card-context.js";
import { MAX_TRADE_OFF } from "./question-preset.js";

const BOTH = { upside: "Nothing is done twice.", downside: "The same checks can fail again." };
const FULL = {
  about: "#84 stopped at Build. Choose where it goes next.",
  why: "Slice 2 failed its checks twice in Build.",
  options: [{ label: "Go on at Build", meaning: "keeps every approval", ...BOTH }],
};

test("a card with what it is about, why now and every option's meaning passes", () => {
  assert.equal(contextRefusal(FULL), undefined);
  assert.equal(contextRefusal({ ...FULL, options: [] }), undefined);
});

test("a card without what it is about is refused and names it", () => {
  const r = contextRefusal({ ...FULL, about: " " });
  assert.match(r ?? "", /no "about"/);
  assert.doesNotMatch(r ?? "", /"why"|"meaning"/);
});

test("a card without why it is asked now is refused and names it", () => {
  const r = contextRefusal({ ...FULL, why: undefined });
  assert.match(r ?? "", /no "why" \(why the owner is asked now\)/);
  assert.doesNotMatch(r ?? "", /"about"|"meaning"/);
});

test("an option without a meaning is refused and named by its label, a plain label too", () => {
  const options = [
    { label: "Go on at Build", meaning: "keeps every approval", ...BOTH },
    { label: "Back to Design", meaning: "", ...BOTH },
    "Stop",
  ];
  const r = contextRefusal({ ...FULL, options });
  assert.match(r ?? "", /"meaning" \(what picking it does\) for "Back to Design", "Stop"/);
  assert.doesNotMatch(r ?? "", /"Go on at Build"/);
});

/** The refusal of a card whose second option has this pair. @param {Record<string, unknown>} pair */
const withPair = (pair) =>
  contextRefusal({ ...FULL, options: [...FULL.options, { label: "Stop", meaning: "ends it", ...pair }] }) ?? ""; // prettier-ignore

test("#350: an option without an upside or a downside is refused; option and part are named", () => {
  assert.match(withPair({ upside: "a" }), /"Stop" has no "downside"/);
  assert.doesNotMatch(withPair({ upside: "a" }), /no "upside"|"Go on at Build"/);
  assert.match(withPair({ upside: " ", downside: "b" }), /"Stop" has no "upside"/);
  assert.match(contextRefusal({ ...FULL, options: ["Plain"] }) ?? "", /"Plain" has no "upside" and no "downside"/); // prettier-ignore
  assert.equal(withPair({ upside: "a", downside: "b" }), "");
});

test("#350: a pair over the limit, a filler or the same text twice is a problem; at the limit it is good", () => {
  const fits = "u".repeat(MAX_TRADE_OFF);
  assert.deepEqual(tradeOffProblems({ upside: ` ${fits} `, downside: "b" }), []);
  assert.deepEqual(tradeOffProblems({ upside: `${fits}u`, downside: "b" }), [
    `141 characters in "upside" (at most 140)`,
  ]);
  for (const filler of ["none", "None.", " N/A ", "n/a."])
    assert.match(tradeOffProblems({ upside: "a", downside: filler }).join(), /^only ".*" as "downside"$/); // prettier-ignore
  assert.deepEqual(tradeOffProblems({ upside: "a", downside: "None of the old cards open." }), []);
  assert.deepEqual(tradeOffProblems({ upside: "It is  Fast", downside: "it is fast " }), [
    'the same text as "upside" and "downside"',
  ]);
});

test("#350: a text nobody can see is no text, and the length counts every space the card keeps", () => {
  assert.match(withPair({ upside: "\u200b\u3164", downside: "b" }), /"Stop" has no "upside"/);
  assert.match(withPair({ upside: "...", downside: "b" }), /"Stop" has no "upside"/);
  assert.match(withPair({ upside: "n/\u200ba", downside: "b" }), /only "n\/a" as "upside"/);
  assert.match(withPair({ upside: "faster", downside: "fas\u200bter" }), /the same text/);
  assert.match(withPair({ upside: "Saves \u200b time", downside: "Saves\ntime" }), /the same text/);
  const wide = `a${" ".repeat(140)}b`;
  assert.match(withPair({ upside: wide, downside: "b" }), /142 characters in "upside"/);
});

test("#350: a tick box needs both texts and no meaning; one refusal names every missing part", () => {
  assert.equal(contextRefusal({ ...FULL, ticks: [{ label: "Also the docs", ...BOTH }] }), undefined); // prettier-ignore
  const r = contextRefusal({ about: "x", options: ["Plain"], ticks: [{ label: "Also the docs" }] });
  assert.match(r ?? "", /no "why".*"meaning" .* for "Plain"; "Plain" has no "upside".*"Also the docs" has no "upside" and no "downside"/); // prettier-ignore
});
