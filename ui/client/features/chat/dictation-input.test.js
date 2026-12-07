import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { attachDictation } from "./dictation-input.js";

/** @typedef {import("./dictation-input.js").DictationTextarea} DictationTextarea */
/** @typedef {import("./dictation-input.js").DictationButton} DictationButton */

const REASON_OLD = "Dictation needs Chrome 139 or newer.";
const REASON_DENIED =
  "Microphone access was blocked. Allow it in the browser, then reload the page.";

/**
 * Wraps `target` so every member read, write and call made on it is recorded in `touched`.
 * An unexpected call (click, dispatchEvent, submit...) shows up as a recorded member.
 * @template {object} T
 * @param {string} name
 * @param {T} target
 * @param {Set<string>} touched
 * @returns {T}
 */
function recorded(name, target, touched) {
  return new Proxy(target, {
    get(t, prop) {
      if (typeof prop === "string") touched.add(`${name}.${prop}`);
      return Reflect.get(t, prop, t);
    },
    set(t, prop, value) {
      touched.add(`${name}.${String(prop)}=`);
      return Reflect.set(t, prop, value, t);
    },
  });
}

/** A fake recognition class and a log of what was done to it. */
function makeFake(availability = "available") {
  /** @type {FakeRecognition[]} */ const instances = [];
  /** @type {unknown[]} */ const installCalls = [];

  class FakeRecognition {
    lang = "";
    continuous = false;
    interimResults = false;
    processLocally = false;
    stops = 0;
    /** @type {((event: SpeechRecognitionEvent) => void) | null} */ onresult = null;
    /** @type {((event: SpeechRecognitionErrorEvent) => void) | null} */ onerror = null;
    /** @type {(() => void) | null} */ onend = null;
    constructor() {
      instances.push(this);
    }
    start() {}
    stop() {
      this.stops++;
    }
    /**
     * @param {string} final
     * @param {string} [interim]
     */
    hear(final, interim = "") {
      /** @type {{ isFinal: boolean, 0: { transcript: string } }[]} */
      const list = [];
      if (final) list.push({ isFinal: true, 0: { transcript: final } });
      if (interim) list.push({ isFinal: false, 0: { transcript: interim } });
      this.onresult?.(
        /** @type {SpeechRecognitionEvent} */ (/** @type {unknown} */ ({ results: list })),
      );
    }
    /** @param {string} error */
    fail(error) {
      this.onerror?.(
        /** @type {SpeechRecognitionErrorEvent} */ (/** @type {unknown} */ ({ error })),
      );
    }
    end() {
      this.onend?.();
    }
    static available() {
      return Promise.resolve(availability);
    }
    /** @param {unknown} options */
    static install(options) {
      installCalls.push(options);
      return new Promise(() => {});
    }
  }

  return { Ctor: FakeRecognition, instances, installCalls };
}

/**
 * The whole fake world around one attachDictation call.
 * @param {{ env?: object, text?: string, caret?: number }} [opts]
 */
async function makeWorld(opts = {}) {
  const fake = makeFake();
  /** @type {Set<string>} */ const touched = new Set();
  /** @type {((event: { button: number, preventDefault: () => void }) => void)[]} */
  const downListeners = [];
  /** @type {Record<string, (() => void)[]>} */ const winListeners = {};
  /** Every add/remove, in order: "add:pointerdown", "remove:blur"... */
  /** @type {string[]} */ const listenerLog = [];
  const caret = opts.caret ?? (opts.text ?? "").length;

  /** @type {{ ranges: [number, number][], focuses: number, changes: number, value: string, selectionStart: number | null, selectionEnd: number | null }} */
  const ta = {
    ranges: [],
    focuses: 0,
    changes: 0,
    value: opts.text ?? "",
    selectionStart: caret,
    selectionEnd: caret,
  };
  /** @type {DictationTextarea} */
  const textareaTarget = {
    get value() {
      return ta.value;
    },
    set value(v) {
      ta.value = v;
    },
    get selectionStart() {
      return ta.selectionStart;
    },
    get selectionEnd() {
      return ta.selectionEnd;
    },
    setSelectionRange(start, end) {
      ta.ranges.push([start, end]);
      ta.selectionStart = start;
      ta.selectionEnd = end;
    },
    focus() {
      ta.focuses++;
    },
  };
  /** @type {string[]} */ const toggles = [];
  /** @type {{ [key: string]: string | undefined }} */ const rawDataset = {};
  /** @type {DictationButton} */
  const buttonTarget = {
    disabled: false,
    title: "",
    classList: recorded(
      "button.classList",
      {
        toggle: (/** @type {string} */ token, /** @type {boolean | undefined} */ force) => {
          toggles.push(`${token}:${String(force)}`);
        },
      },
      touched,
    ),
    dataset: recorded("button.dataset", rawDataset, touched),
    addEventListener(type, listener) {
      listenerLog.push(`add:${type}`);
      downListeners.push(listener);
    },
    removeEventListener(type, listener) {
      listenerLog.push(`remove:${type}`);
      const i = downListeners.indexOf(listener);
      if (i >= 0) downListeners.splice(i, 1);
    },
  };
  const winTarget = {
    /**
     * @param {"pointerup" | "pointercancel" | "blur"} type
     * @param {() => void} listener
     */
    addEventListener(type, listener) {
      listenerLog.push(`add:${type}`);
      (winListeners[type] ??= []).push(listener);
    },
    /**
     * @param {"pointerup" | "pointercancel" | "blur"} type
     * @param {() => void} listener
     */
    removeEventListener(type, listener) {
      listenerLog.push(`remove:${type}`);
      const list = winListeners[type] ?? [];
      const i = list.indexOf(listener);
      if (i >= 0) list.splice(i, 1);
    },
  };
  const hintTarget = { textContent: /** @type {string | null} */ ("seed") };

  const textarea = recorded("textarea", textareaTarget, touched);
  const button = recorded("button", buttonTarget, touched);
  const win = recorded("win", winTarget, touched);
  const hint = recorded("hint", hintTarget, touched);

  const attach = async () => {
    const h = attachDictation({
      textarea,
      button,
      hint,
      win,
      env: opts.env ?? { SpeechRecognition: fake.Ctor },
      onChange: () => {
        ta.changes++;
      },
    });
    // init() awaits available(): let its microtasks run (no timers).
    for (let i = 0; i < 5; i++) await Promise.resolve();
    return h;
  };
  const handle = await attach();

  return {
    fake,
    ta,
    touched,
    toggles,
    button: {
      get disabled() {
        return buttonTarget.disabled;
      },
      get title() {
        return buttonTarget.title;
      },
      dataset: rawDataset,
    },
    hint: hintTarget,
    handle,
    attach,
    listenerLog,
    /** @param {number} [buttonNumber] */
    press(buttonNumber = 0) {
      /** @type {string[]} */ const prevented = [];
      for (const l of downListeners) {
        l({
          button: buttonNumber,
          preventDefault: () => {
            prevented.push("preventDefault");
          },
        });
      }
      return prevented;
    },
    /** @param {"pointerup" | "pointercancel" | "blur"} type */
    fireWin(type) {
      for (const l of winListeners[type] ?? []) l();
    },
    /** The one live recognition instance. */
    live() {
      const rec = fake.instances[fake.instances.length - 1];
      assert.ok(rec, "a recognition was created");
      return rec;
    },
  };
}

void test("speaking writes final+interim at the saved caret, keeps the text around it, and touches nothing else", async () => {
  const w = await makeWorld({ text: "hello world", caret: 5 });
  assert.equal(w.button.dataset.state, "ready");

  assert.deepEqual(w.press(2), [], "non-primary button: no preventDefault");
  assert.equal(w.fake.instances.length, 0, "non-primary pointerdown starts nothing");
  assert.equal(w.button.dataset.state, "ready");

  assert.deepEqual(w.press(0), ["preventDefault"]);
  assert.equal(w.fake.instances.length, 1);
  assert.equal(w.button.dataset.state, "listening");

  // The caret moves after the press: the saved one must still be used.
  w.ta.selectionStart = 0;
  w.ta.selectionEnd = 0;
  w.live().hear("big", " red");
  assert.equal(w.ta.value, "hello big red world");
  assert.deepEqual(w.ta.ranges, [[13, 13]]);
  assert.equal(w.ta.changes, 1);

  w.live().hear("big red");
  assert.equal(w.ta.value, "hello big red world");
  assert.deepEqual(w.ta.ranges, [
    [13, 13],
    [13, 13],
  ]);
  assert.equal(w.ta.changes, 2);
  assert.ok(w.ta.focuses >= 2);

  w.handle.release();
  assert.deepEqual(
    [...w.touched].sort(),
    [
      "button.addEventListener",
      "button.classList",
      "button.dataset",
      "button.dataset.state",
      "button.dataset.state=",
      "button.disabled=",
      "button.title=",
      "button.classList.toggle",
      "hint.textContent=",
      "textarea.focus",
      "textarea.selectionEnd",
      "textarea.selectionStart",
      "textarea.setSelectionRange",
      "textarea.value",
      "textarea.value=",
      "win.addEventListener",
    ].sort(),
    "only the expected members were touched (no click, dispatchEvent, submit, requestSubmit)",
  );
  // The textarea fake has no addEventListener: a call would throw inside attachDictation or
  // onText and fail this test (makeWorld and hear() are not wrapped in a catch).
  assert.ok(!w.touched.has("textarea.addEventListener"), "no input listener is registered");
});

void test("pointerup, pointercancel and blur each stop the recognition once, in separate holds", async () => {
  const w = await makeWorld();
  for (const type of /** @type {const} */ (["pointerup", "pointercancel", "blur"])) {
    w.press();
    const rec = w.live();
    assert.equal(rec.stops, 0, `${type}: not stopped before release`);
    w.fireWin(type);
    assert.equal(rec.stops, 1, `${type} stops once`);
    rec.end();
    assert.equal(w.button.dataset.state, "ready");
  }
  assert.equal(w.fake.instances.length, 3);
});

void test("the returned release() stops the hold; a pointerup with no hold stops nothing", async () => {
  const w = await makeWorld();
  w.fireWin("pointerup");
  w.handle.release();
  assert.equal(w.fake.instances.length, 0, "no hold, no recognition, nothing to stop");

  w.press();
  const rec = w.live();
  w.handle.release();
  assert.equal(rec.stops, 1);
  rec.end();

  w.fireWin("pointerup");
  w.fireWin("blur");
  assert.equal(rec.stops, 1, "no open hold: no further stop()");
});

void test("unsupported: the button is disabled and the reason is in title and hint", async () => {
  const w = await makeWorld({ env: {} });
  assert.equal(w.button.disabled, true);
  assert.equal(w.button.title, REASON_OLD);
  assert.equal(w.hint.textContent, REASON_OLD);
  assert.equal(w.button.dataset.state, "unsupported");
  w.press();
  assert.equal(w.fake.instances.length, 0);
});

void test("needs-download: enabled; a press installs once and creates no recognition", async () => {
  const fake = makeFake("downloadable");
  const w = await makeWorld({ env: { SpeechRecognition: fake.Ctor } });
  assert.equal(w.button.dataset.state, "needs-download");
  assert.equal(w.button.disabled, false);
  assert.equal(w.hint.textContent, "");

  w.press();
  assert.equal(fake.installCalls.length, 1);
  assert.equal(fake.instances.length, 0);
  assert.equal(w.button.dataset.state, "downloading");
  assert.equal(w.button.disabled, true);
});

void test("denied after a not-allowed error: disabled with the reason", async () => {
  const w = await makeWorld();
  assert.equal(w.button.disabled, false);
  w.press();
  w.live().fail("not-allowed");
  assert.equal(w.button.dataset.state, "denied");
  assert.equal(w.button.disabled, true);
  assert.equal(w.button.title, REASON_DENIED);
  assert.equal(w.hint.textContent, REASON_DENIED);
  assert.ok(w.toggles.includes("listening:false"));
});

void test("the module imports exactly one thing: ./dictation.js", () => {
  const source = readFileSync(new URL("./dictation-input.js", import.meta.url), "utf8");
  const imports = [...source.matchAll(/^\s*import\s[^;]*?from\s*["']([^"']+)["']/gm)].map(
    (m) => m[1],
  );
  assert.deepEqual(imports, ["./dictation.js"]);
  assert.equal(source.match(/^\s*import\s*["']/gm), null, "no side-effect imports");
  assert.equal(source.match(/^\s*import\b/gm)?.length, 1, "exactly one import statement");
  assert.equal(source.match(/\brequire\s*\(/g), null);
});

for (const [label, outside] of /** @type {const} */ ([
  ["Send clears the input", ""],
  ["a quick-fill chip replaces the input", "other text"],
  ["the user types into the input", "draft hello!"],
])) {
  void test(`an outside change closes the hold: ${label}`, async () => {
    const w = await makeWorld({ text: "draft" });
    w.press();
    const rec = w.live();
    rec.hear("hello");
    assert.equal(w.ta.value, "draft hello");
    const rangesBefore = w.ta.ranges.length;
    const changesBefore = w.ta.changes;

    w.ta.value = outside;
    rec.hear("hello world");
    assert.equal(w.ta.value, outside, "the outside value is left alone");
    assert.equal(w.ta.ranges.length, rangesBefore, "no caret move after the outside change");
    assert.equal(w.ta.changes, changesBefore, "no onChange after the outside change");
    assert.equal(rec.stops, 1, "the recognition was told to stop");
    rec.hear("hello world again");
    assert.equal(w.ta.value, outside, "a later result is still ignored");
    assert.equal(w.ta.ranges.length, rangesBefore);
    assert.equal(w.ta.changes, changesBefore);
    assert.equal(rec.stops, 1, "stop() is not repeated");

    rec.end();
    assert.equal(w.button.dataset.state, "ready");
    w.ta.value = "ab cd";
    w.ta.selectionStart = 2;
    w.ta.selectionEnd = 2;
    w.press();
    assert.equal(w.fake.instances.length, 2, "a new press starts a new hold");
    w.live().hear("x");
    assert.equal(w.ta.value, "ab x cd", "the new hold writes at the new caret");
    assert.equal(w.ta.changes, changesBefore + 1);
  });
}

void test("a second pointerdown while still listening (after release, before end) is not accepted", async () => {
  const w = await makeWorld();
  w.press();
  const rec = w.live();
  rec.hear("hello");
  assert.equal(w.ta.value, "hello");
  w.fireWin("pointerup");
  assert.equal(w.button.dataset.state, "listening", "still listening until the end event");

  assert.deepEqual(w.press(), ["preventDefault"], "the press is still prevented");
  assert.equal(w.fake.instances.length, 1, "no new recognition");

  rec.hear("hello world");
  assert.equal(w.ta.value, "hello world", "the first hold keeps its base: the text is held once");
  rec.end();
  assert.equal(w.button.dataset.state, "ready");
});

void test("the hint says downloading, and stays empty while listening and in ready", async () => {
  const fake = makeFake("downloadable");
  const d = await makeWorld({ env: { SpeechRecognition: fake.Ctor } });
  assert.equal(d.hint.textContent, "");
  d.press();
  assert.equal(d.button.dataset.state, "downloading");
  assert.equal(d.hint.textContent, "Downloading the dictation language pack…");

  const w = await makeWorld();
  assert.equal(w.hint.textContent, "");
  w.press();
  assert.equal(w.hint.textContent, "", "no line appears on a press: it moved the page");
  w.fireWin("pointerup");
  w.live().end();
  assert.equal(w.button.dataset.state, "ready");
  assert.equal(w.hint.textContent, "");
});

void test("detach removes the four listeners it added; a second detach is harmless", async () => {
  const w = await makeWorld();
  w.handle.detach();
  w.handle.detach();
  const adds = w.listenerLog.filter((e) => e.startsWith("add:")).map((e) => e.slice(4));
  const removes = w.listenerLog.filter((e) => e.startsWith("remove:")).map((e) => e.slice(7));
  assert.deepEqual(adds.sort(), ["blur", "pointercancel", "pointerdown", "pointerup"]);
  assert.deepEqual(removes.sort(), adds, "each added listener is removed exactly once");
  assert.deepEqual(w.press(), [], "a press after detach reaches no listener");
  assert.equal(w.fake.instances.length, 0, "a press after detach starts nothing");
});

void test("detach during a hold releases it, and later text or state writes nothing", async () => {
  const w = await makeWorld({ text: "draft" });
  w.press();
  const rec = w.live();
  rec.hear("hello");
  assert.equal(w.ta.value, "draft hello");
  const changes = w.ta.changes;
  w.handle.detach();
  assert.equal(rec.stops, 1, "the running hold was released");
  w.touched.clear();
  rec.hear("hello world");
  rec.fail("not-allowed");
  rec.end();
  assert.equal(w.ta.value, "draft hello", "a late result writes nothing");
  assert.equal(w.ta.changes, changes, "no onChange");
  assert.equal(w.button.dataset.state, "listening", "a late state writes nothing");
  assert.deepEqual([...w.touched], [], "neither textarea, button nor hint was touched");
});

// #127: an image-only send leaves the box "" as it was, so the outside-change check cannot see it;
// the composer cancels the hold after the send instead.
void test("cancel during a hold releases it; a later result writes nothing though the value is unchanged", async () => {
  const w = await makeWorld();
  w.press();
  const rec = w.live();
  w.handle.cancel();
  assert.equal(rec.stops, 1, "the hold was released");
  rec.hear("late words");
  assert.equal(w.ta.value, "", "the late result is not written into the empty box");
  assert.equal(w.ta.changes, 0, "no onChange");
});

void test("a new press after cancel starts a fresh hold that writes", async () => {
  const w = await makeWorld();
  w.press();
  w.handle.cancel();
  w.live().end();
  w.press();
  assert.equal(w.fake.instances.length, 2, "the press starts a new recognition");
  w.live().hear("fresh");
  assert.equal(w.ta.value, "fresh");
  assert.equal(w.ta.changes, 1);
});

void test("cancel with no hold stops nothing and leaves the button ready", async () => {
  const w = await makeWorld();
  w.handle.cancel();
  assert.equal(w.fake.instances.length, 0);
  assert.equal(w.button.dataset.state, "ready");
  w.press();
  w.handle.release();
  w.live().end();
  w.handle.cancel();
  assert.equal(w.live().stops, 1, "cancel after the hold ended stops nothing more");
});

void test("attach, detach, attach on the same elements leaves one live instance: one press, one hold", async () => {
  const w = await makeWorld();
  w.handle.detach();
  const second = await w.attach();
  assert.equal(w.button.dataset.state, "ready");
  w.press();
  assert.equal(w.fake.instances.length, 1, "one press starts one recognition");
  w.fireWin("pointerup");
  assert.equal(w.live().stops, 1, "one release stops it once");
  second.detach();
});
