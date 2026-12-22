// contextRefusal (#230): a card without what it is about, why now, or an option's meaning is
// refused, and the refusal names the missing part; a card with all three passes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { contextRefusal } from "./card-context.js";

const FULL = {
  about: "#84 stopped at Build. Choose where it goes next.",
  why: "Slice 2 failed its checks twice in Build.",
  options: [{ label: "Go on at Build", meaning: "keeps every approval" }],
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
    { label: "Go on at Build", meaning: "keeps every approval" },
    { label: "Back to Design", meaning: "" },
    "Stop",
  ];
  const r = contextRefusal({ ...FULL, options });
  assert.match(r ?? "", /"meaning" \(what picking it does\) for "Back to Design", "Stop"/);
  assert.doesNotMatch(r ?? "", /"Go on at Build"/);
});
