import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDictation, insertAt, LANG, ON_DEVICE } from "./dictation.js";

/**
 * One fake recognition class plus a log of everything the module did to it.
 * @param {{ availability?: string, throwOnAvailable?: boolean, throwOnStart?: boolean, throwOnStop?: boolean }} [opts]
 */
function makeFake(opts = {}) {
  const availability = opts.availability ?? "available";
  /** @type {{ processLocally: boolean, lang: string, continuous: boolean, interimResults: boolean }[]} */
  const starts = [];
  /** @type {unknown[]} */ const availableCalls = [];
  /** @type {unknown[]} */ const installCalls = [];
  /** @type {FakeRecognition[]} */ const instances = [];
  const log = { starts, availableCalls, installCalls, instances, stops: 0 };
  /** @type {(ok: boolean) => void} */
  let settleInstall = () => {};
  /** @type {((value: unknown) => void) | null} */
  let failInstall = null;
  const installPromise = new Promise((resolve, reject) => {
    settleInstall = resolve;
    failInstall = (value) => {
      reject(value);
    };
  });

  class FakeRecognition {
    lang = "";
    continuous = false;
    interimResults = false;
    processLocally = false;
    /** @type {((event: SpeechRecognitionEvent) => void) | null} */ onresult = null;
    /** @type {((event: SpeechRecognitionErrorEvent) => void) | null} */ onerror = null;
    /** @type {(() => void) | null} */ onend = null;
    constructor() {
      instances.push(this);
    }
    start() {
      starts.push({
        processLocally: this.processLocally,
        lang: this.lang,
        continuous: this.continuous,
        interimResults: this.interimResults,
      });
      if (opts.throwOnStart) throw new Error("InvalidStateError");
    }
    stop() {
      log.stops++;
      if (opts.throwOnStop) throw new Error("InvalidStateError");
    }
    /** @param {unknown[]} results */
    fireResult(results) {
      this.onresult?.(/** @type {SpeechRecognitionEvent} */ (/** @type {unknown} */ ({ results })));
    }
    /** @param {string} error */
    fireError(error) {
      this.onerror?.(
        /** @type {SpeechRecognitionErrorEvent} */ (/** @type {unknown} */ ({ error })),
      );
    }
    fireEnd() {
      this.onend?.();
    }
    /** @param {unknown} options */
    static available(options) {
      availableCalls.push(options);
      if (opts.throwOnAvailable) return Promise.reject(new Error("boom"));
      return Promise.resolve(availability);
    }
    /** @param {unknown} options */
    static install(options) {
      installCalls.push(options);
      return installPromise;
    }
  }

  return {
    Ctor: FakeRecognition,
    log,
    /** @param {boolean} ok */
    resolveInstall: async (ok) => {
      settleInstall(ok);
      await installPromise;
      await Promise.resolve();
    },
    /** @param {unknown} [value] */
    rejectInstall: async (value = new Error("install failed")) => {
      failInstall?.(value);
      await installPromise.catch(() => {});
      await Promise.resolve();
    },
  };
}

/**
 * @param {unknown} SpeechRecognition
 */
function makeDictation(SpeechRecognition) {
  /** @type {{ state: string, reason?: string }[]} */ const states = [];
  /** @type {{ final: string, interim: string }[]} */ const texts = [];
  const d = createDictation({
    onText: (t) => texts.push(t),
    onState: (state, reason) => states.push({ state, reason }),
    env: { SpeechRecognition },
  });
  return { d, states, texts, last: () => states[states.length - 1] };
}

/**
 * A ready dictation that is already listening; returns the live fake instance.
 * @param {ReturnType<typeof makeFake>} fake
 */
async function listening(fake) {
  const h = makeDictation(fake.Ctor);
  await h.d.init();
  h.d.press();
  const rec = fake.log.instances[0];
  assert.ok(rec, "press in ready creates a recognition");
  return { ...h, rec };
}

void test("recognition is set to on-device English before start() is called", async () => {
  const fake = makeFake();
  const { d } = makeDictation(fake.Ctor);
  await d.init();
  assert.deepEqual(fake.log.availableCalls, [{ langs: ["en-US"], processLocally: true }]);
  d.press();
  assert.equal(fake.log.starts.length, 1);
  assert.deepEqual(fake.log.starts[0], {
    processLocally: true,
    lang: "en-US",
    continuous: true,
    interimResults: true,
  });
  assert.equal(ON_DEVICE, true);
  assert.equal(LANG, "en-US");
});

void test("no SpeechRecognition constructor is unsupported with a reason", async () => {
  const { d, states } = makeDictation(undefined);
  await d.init();
  assert.equal(states.length, 1);
  assert.equal(states[0]?.state, "unsupported");
  assert.match(states[0]?.reason ?? "", /Chrome/);
});

void test("a constructor without available/install statics is unsupported", async () => {
  class Bare {}
  const { d, states } = makeDictation(Bare);
  await d.init();
  assert.equal(states.length, 1);
  assert.equal(states[0]?.state, "unsupported");
  assert.ok(states[0]?.reason);
  d.press();
  assert.equal(states.length, 1, "press on a bare constructor changes nothing");

  let availableCalls = 0;
  class AvailableOnly {
    static available() {
      availableCalls++;
      return Promise.resolve("available");
    }
  }
  const h = makeDictation(AvailableOnly);
  await h.d.init();
  assert.equal(h.last()?.state, "unsupported", "available() alone is not enough");
  assert.equal(availableCalls, 0);
});

void test("available answering unavailable (or throwing) is unsupported with a reason", async () => {
  const fake = makeFake({ availability: "unavailable" });
  const a = makeDictation(fake.Ctor);
  await a.d.init();
  assert.equal(a.last()?.state, "unsupported");
  assert.ok(a.last()?.reason);

  const broken = makeFake({ throwOnAvailable: true });
  const b = makeDictation(broken.Ctor);
  await b.d.init();
  assert.equal(b.last()?.state, "unsupported");
  assert.ok(b.last()?.reason);
});

void test("press while unsupported or denied does nothing", async () => {
  const fake = makeFake({ availability: "unavailable" });
  const u = makeDictation(fake.Ctor);
  await u.d.init();
  const before = u.states.length;
  u.d.press();
  u.d.release();
  assert.equal(fake.log.instances.length, 0);
  assert.equal(fake.log.starts.length, 0);
  assert.equal(fake.log.installCalls.length, 0);
  assert.equal(u.states.length, before);

  const ready = makeFake();
  const { d, states, rec } = await listening(ready);
  rec.fireError("not-allowed");
  rec.fireEnd();
  const deniedCount = states.length;
  d.press();
  assert.equal(ready.log.instances.length, 1, "no second recognition after denial");
  assert.equal(ready.log.starts.length, 1);
  assert.equal(states.length, deniedCount);
});

void test("needs-download: the first press installs, reports downloading and never listens", async () => {
  const fake = makeFake({ availability: "downloadable" });
  const { d, states, last } = makeDictation(fake.Ctor);
  await d.init();
  assert.equal(last()?.state, "needs-download");
  assert.equal(fake.log.installCalls.length, 0);

  d.press();
  assert.deepEqual(fake.log.installCalls, [{ langs: ["en-US"], processLocally: true }]);
  assert.equal(last()?.state, "downloading");
  assert.equal(fake.log.instances.length, 0, "the install press creates no recognition");
  assert.equal(fake.log.starts.length, 0, "the install press never calls start()");

  await fake.resolveInstall(true);
  assert.equal(last()?.state, "ready");
  assert.equal(fake.log.installCalls.length, 1);
  assert.equal(fake.log.instances.length, 0);
  assert.equal(states.filter((s) => s.state === "downloading").length, 1);
});

void test("available answering downloading is needs-download, so a press installs and reaches ready", async () => {
  const fake = makeFake({ availability: "downloading" });
  const { d, last } = makeDictation(fake.Ctor);
  await d.init();
  assert.equal(last()?.state, "needs-download");
  d.press();
  assert.deepEqual(fake.log.installCalls, [{ langs: ["en-US"], processLocally: true }]);
  assert.equal(last()?.state, "downloading");
  await fake.resolveInstall(true);
  assert.equal(last()?.state, "ready");
});

void test("the install request asks for the on-device English pack (Chrome ignores it without processLocally)", async () => {
  const fake = makeFake({ availability: "downloadable" });
  const { d } = makeDictation(fake.Ctor);
  await d.init();
  d.press();
  assert.equal(fake.log.installCalls.length, 1);
  const options = /** @type {{ langs: string[], processLocally: boolean }} */ (
    fake.log.installCalls[0]
  );
  assert.deepEqual(options.langs, ["en-US"]);
  assert.equal(options.processLocally, true);
});

void test("a rejected install shows what Chrome said in the reason, on one line", async () => {
  const fake = makeFake({ availability: "downloadable" });
  const { d, last } = makeDictation(fake.Ctor);
  await d.init();
  d.press();
  const err = new Error("Requires handling a user gesture\nwhen availability is downloadable.");
  err.name = "NotAllowedError";
  await fake.rejectInstall(err);
  assert.deepEqual(last(), {
    state: "unsupported",
    reason:
      "The dictation language pack could not be downloaded. Chrome said: NotAllowedError: Requires handling a user gesture when availability is downloadable.",
  });

  const plain = makeFake({ availability: "downloadable" });
  const p = makeDictation(plain.Ctor);
  await p.d.init();
  p.d.press();
  await plain.rejectInstall("network down");
  assert.equal(
    p.last()?.reason,
    "The dictation language pack could not be downloaded. Chrome said: network down",
  );
});

void test("an install that resolves false says Chrome refused the request", async () => {
  const fake = makeFake({ availability: "downloadable" });
  const { d, last } = makeDictation(fake.Ctor);
  await d.init();
  d.press();
  await fake.resolveInstall(false);
  assert.deepEqual(last(), {
    state: "unsupported",
    reason: "The dictation language pack could not be downloaded. Chrome refused the request.",
  });
});

void test("start() throwing returns to ready and a later release stops nothing", async () => {
  const fake = makeFake({ throwOnStart: true });
  const { d, states, last } = makeDictation(fake.Ctor);
  await d.init();
  d.press();
  assert.equal(fake.log.starts.length, 1);
  assert.deepEqual(last(), { state: "ready", reason: undefined });
  assert.deepEqual(
    states.map((s) => s.state),
    ["ready", "listening", "ready"],
  );
  d.release();
  assert.equal(fake.log.stops, 0, "release after a failed start calls no stop()");
});

void test("a failed install (false or rejected) is unsupported with a reason", async () => {
  const fake = makeFake({ availability: "downloadable" });
  const a = makeDictation(fake.Ctor);
  await a.d.init();
  a.d.press();
  await fake.resolveInstall(false);
  assert.equal(a.last()?.state, "unsupported");
  assert.ok(a.last()?.reason);
  assert.equal(fake.log.starts.length, 0);

  const rejecting = makeFake({ availability: "downloadable" });
  const b = makeDictation(rejecting.Ctor);
  await b.d.init();
  b.d.press();
  await rejecting.rejectInstall();
  assert.equal(b.last()?.state, "unsupported");
  assert.ok(b.last()?.reason);
});

void test("press in ready starts listening once", async () => {
  const fake = makeFake();
  const { last } = await listening(fake);
  assert.equal(last()?.state, "listening");
  assert.equal(fake.log.starts.length, 1);
  assert.equal(fake.log.installCalls.length, 0);
});

void test("release stops once and the end event returns to ready", async () => {
  const fake = makeFake();
  const { d, rec, last } = await listening(fake);
  d.release();
  assert.equal(fake.log.stops, 1);
  assert.equal(last()?.state, "listening", "stop() alone does not change the state");
  rec.fireEnd();
  assert.equal(last()?.state, "ready");
  d.release();
  assert.equal(fake.log.stops, 1, "release when not listening does not stop again");
});

void test("two releases before the end event call stop() once; the next press stops its own recognition once", async () => {
  const fake = makeFake();
  const { d, rec, last } = await listening(fake);
  d.release();
  d.release();
  assert.equal(fake.log.stops, 1, "a second release on the same recognition calls no stop()");
  assert.equal(last()?.state, "listening");
  rec.fireEnd();
  assert.equal(last()?.state, "ready");
  d.press();
  assert.equal(fake.log.instances.length, 2);
  d.release();
  d.release();
  assert.equal(fake.log.stops, 2, "the new recognition is stopped exactly once");
});

void test("stop() throwing does not escape release(), returns to ready and is not retried", async () => {
  const fake = makeFake({ throwOnStop: true });
  const { d, last } = await listening(fake);
  assert.doesNotThrow(() => {
    d.release();
  });
  assert.equal(fake.log.stops, 1, "stop() was called");
  assert.equal(last()?.state, "ready", "no end event is needed to leave listening");
  assert.doesNotThrow(() => {
    d.release();
  });
  assert.equal(fake.log.stops, 1, "a throwing stop() is not called again");
});

void test("not-allowed is denied with a reason and a later end event does not bring ready back", async () => {
  const fake = makeFake();
  const { rec, states, last } = await listening(fake);
  rec.fireError("not-allowed");
  assert.equal(last()?.state, "denied");
  assert.ok(last()?.reason);
  const count = states.length;
  rec.fireEnd();
  assert.equal(last()?.state, "denied");
  assert.equal(states.length, count, "the end event reports nothing after denial");
});

void test("onresult splits the whole result list into final and interim text", async () => {
  const fake = makeFake();
  const { rec, texts } = await listening(fake);
  rec.fireResult([
    Object.assign([{ transcript: "hello there" }], { isFinal: true }),
    Object.assign([{ transcript: " how are" }], { isFinal: false }),
  ]);
  assert.deepEqual(texts, [{ final: "hello there", interim: " how are" }]);
});

void test("insertAt pads with one space only where text would touch a word", () => {
  assert.deepEqual(insertAt("", 0, 0, "hi"), { value: "hi", caret: 2 });
  assert.deepEqual(insertAt("abcd", 2, 2, "hi"), { value: "ab hi cd", caret: 5 });
  assert.deepEqual(insertAt("ab ", 3, 3, "hi"), { value: "ab hi", caret: 5 });
  assert.deepEqual(insertAt("ab cd", 3, 3, "hi"), { value: "ab hi cd", caret: 5 });
  assert.deepEqual(insertAt("ab\ncd", 3, 3, "hi"), { value: "ab\nhi cd", caret: 5 });
  assert.deepEqual(insertAt("ab ", 1, 1, "hi"), { value: "a hi b ", caret: 4 });
});

void test("insertAt replaces a selection and empty text only removes it", () => {
  assert.deepEqual(insertAt("one two three", 4, 7, "2"), { value: "one 2 three", caret: 5 });
  assert.deepEqual(insertAt("abXYcd", 2, 4, "hi"), { value: "ab hi cd", caret: 5 });
  assert.deepEqual(insertAt("abXYcd", 2, 4, ""), { value: "abcd", caret: 2 });
  assert.deepEqual(insertAt("ab XY cd", 3, 5, ""), { value: "ab  cd", caret: 3 });
});

void test("dictation.js has no import statement, so it can reach nothing that sends", () => {
  const source = readFileSync(new URL("./dictation.js", import.meta.url), "utf8");
  assert.equal(/^\s*import[\s{*"']/m.test(source), false);
  assert.equal(/\bimport\s*\(/.test(source), false);
});
