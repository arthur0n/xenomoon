// composer-text.js: the fill/append text rules and the request channel's delivery (queued until a
// composer subscribes, in order, exactly once, nothing after unsubscribe).
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyRequest, appended, filled, makeComposerChannel } from "./composer-text.js";

/** A listener that records what it receives. */
const recorder = () => {
  /** @type {import("./composer-text.js").ComposerRequest[]} */
  const got = [];
  /** @param {import("./composer-text.js").ComposerRequest} r */
  const fn = (r) => {
    got.push(r);
  };
  return { got, fn };
};

void test("append: empty box takes the text alone; typed text gets one space then the text", () => {
  assert.equal(appended("", "@design/a.md"), "@design/a.md");
  assert.equal(appended("look at", "@design/a.md"), "look at @design/a.md");
  assert.equal(applyRequest("look at", { kind: "append", text: "@x" }), "look at @x");
});

void test("fill replaces whatever the box held", () => {
  assert.equal(filled("typed text", "starter prompt"), "starter prompt");
  assert.equal(applyRequest("typed text", { kind: "fill", text: "starter" }), "starter");
});

void test("requests made before any subscriber arrive on subscribe, in order, once", () => {
  const ch = makeComposerChannel();
  ch.fillComposer("one");
  ch.appendToComposer("two");
  const a = recorder();
  ch.onComposerRequest(a.fn);
  assert.deepEqual(a.got, [
    { kind: "fill", text: "one" },
    { kind: "append", text: "two" },
  ]);
  const b = recorder();
  ch.onComposerRequest(b.fn);
  assert.deepEqual(b.got, []);
});

void test("after unsubscribe a listener gets nothing and the request waits for the next one", () => {
  const ch = makeComposerChannel();
  const a = recorder();
  ch.onComposerRequest(a.fn)();
  ch.appendToComposer("later");
  assert.deepEqual(a.got, []);
  const b = recorder();
  ch.onComposerRequest(b.fn);
  assert.deepEqual(b.got, [{ kind: "append", text: "later" }]);
});

void test("StrictMode subscribe, unsubscribe, subscribe: each request reaches the composer once", () => {
  const ch = makeComposerChannel();
  ch.fillComposer("early");
  const a = recorder();
  const offA = ch.onComposerRequest(a.fn);
  offA();
  const b = recorder();
  ch.onComposerRequest(b.fn);
  offA();
  ch.appendToComposer("late");
  assert.deepEqual(
    [...a.got, ...b.got],
    [
      { kind: "fill", text: "early" },
      { kind: "append", text: "late" },
    ],
  );
  assert.deepEqual(b.got, [{ kind: "append", text: "late" }]);
});
