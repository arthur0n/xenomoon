// Tests for the composer's DOM-free rules (composer-send.js) against ui/client/features/chat/composer.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { initialState } from "../../../../client/core/store.js";
import { grownHeight, isSendKey, sendClass, sendComposer, sendLabel } from "./composer-send.js";

/** @typedef {import("../../../../client/core/store.js").State} State */

/** A fake store and send that log every call, in order, and fold `update`s into a real state.
 * @param {Partial<State>} [start] */
function harness(start = {}) {
  /** @type {string[]} */
  const calls = [];
  /** @type {object[]} */
  const sent = [];
  /** @type {unknown[][]} */
  const added = [];
  let state = /** @type {State} */ ({ ...initialState(), ...start });
  const store = {
    /** @param {string} text @param {string[]} [images] */
    addUser: (text, images) => {
      calls.push("addUser");
      added.push([text, images]);
      return "c1";
    },
    /** @param {(s: Readonly<State>) => State} fn */
    update: (fn) => {
      const before = state;
      state = fn(state);
      const busyOrStatus =
        state.busy !== before.busy || state.session.status !== before.session.status;
      calls.push(busyOrStatus ? "update:busy" : "update:thinking");
    },
  };
  /** @param {object} msg */
  const send = (msg) => {
    calls.push("send");
    sent.push(msg);
  };
  return { calls, sent, added, store, send, state: () => state };
}

void test("empty or whitespace-only text sends nothing and touches no state", () => {
  for (const value of ["", "   ", "\n\t "]) {
    const h = harness();
    assert.equal(sendComposer(value, h), false);
    assert.deepEqual(h.calls, []);
  }
});

void test("a send runs in composer.js order: user turn, thinking, user_input, busy + running", () => {
  const h = harness();
  assert.equal(sendComposer("  build it \n", h), true);
  assert.deepEqual(h.calls, ["addUser", "update:thinking", "send", "update:busy"]);
  assert.deepEqual(h.added, [["build it", []]]);
  assert.deepEqual(h.sent, [{ type: "user_input", text: "build it", images: [], cid: "c1" }]);
  assert.deepEqual(h.state().thinking, { active: true, label: "thinking…" });
  assert.equal(h.state().busy, true);
  assert.equal(h.state().session.status, "running");
});

void test("sending while busy still sends: the server queues it", () => {
  const h = harness({ busy: true });
  assert.equal(sendComposer("next", h), true);
  assert.deepEqual(h.calls, ["addUser", "update:thinking", "send", "update:busy"]);
  assert.equal(h.sent.length, 1);
});

void test("the send button reads Queue Message with class queued only while busy", () => {
  assert.equal(sendLabel(false), "Send");
  assert.equal(sendLabel(true), "Queue Message");
  assert.equal(sendClass(false), "btn primary");
  assert.equal(sendClass(true), "btn primary queued");
});

void test("Enter sends; Shift+Enter and other keys do not", () => {
  assert.equal(isSendKey({ key: "Enter", shiftKey: false }), true);
  assert.equal(isSendKey({ key: "Enter", shiftKey: true }), false);
  assert.equal(isSendKey({ key: "a", shiftKey: false }), false);
});

void test("the box grows with its content up to 120 px", () => {
  assert.equal(grownHeight(38), 38);
  assert.equal(grownHeight(120), 120);
  assert.equal(grownHeight(400), 120);
});

const PNG = { media_type: "image/png", data: "QQ==", dataUrl: "data:image/png;base64,QQ==" };
const JPG = { media_type: "image/jpeg", data: "Qg==", dataUrl: "data:image/jpeg;base64,Qg==" };

void test("images without text send, in composer.js order", () => {
  const h = harness();
  assert.equal(sendComposer("  ", h, [PNG]), true);
  assert.deepEqual(h.calls, ["addUser", "update:thinking", "send", "update:busy"]);
  assert.equal(h.sent.length, 1);
});

void test("whitespace text with an empty attachment list sends nothing", () => {
  const h = harness();
  assert.equal(sendComposer(" \n ", h, []), false);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.sent, []);
});

void test("the user turn gets the data URLs and the text", () => {
  const h = harness();
  sendComposer("look", h, [PNG, JPG]);
  assert.deepEqual(h.added, [["look", [PNG.dataUrl, JPG.dataUrl]]]);
});

/** The harness plus an `onSent` that logs into the same call list. @param {ReturnType<typeof harness>} h */
const withOnSent = (h) => ({
  ...h,
  onSent: () => {
    h.calls.push("onSent");
  },
});

void test("onSent runs once, last, after a text send", () => {
  const h = harness();
  assert.equal(sendComposer("go", withOnSent(h)), true);
  assert.deepEqual(h.calls, ["addUser", "update:thinking", "send", "update:busy", "onSent"]);
});

void test("onSent runs once, last, after an image-only send with empty text", () => {
  const h = harness();
  assert.equal(sendComposer("", withOnSent(h), [PNG]), true);
  assert.deepEqual(h.calls, ["addUser", "update:thinking", "send", "update:busy", "onSent"]);
});

void test("onSent does not run when nothing is sent", () => {
  const h = harness();
  assert.equal(sendComposer("  ", withOnSent(h), []), false);
  assert.deepEqual(h.calls, []);
  assert.deepEqual(h.sent, []);
});

void test("the user_input payload carries media_type + data, no dataUrl", () => {
  const h = harness();
  sendComposer("look", h, [PNG, JPG]);
  assert.deepEqual(h.sent, [
    {
      type: "user_input",
      text: "look",
      images: [
        { media_type: "image/png", data: "QQ==" },
        { media_type: "image/jpeg", data: "Qg==" },
      ],
      cid: "c1",
    },
  ]);
});
