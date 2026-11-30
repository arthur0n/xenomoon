// Hold-to-talk dictation over Chrome's built-in (on-device) Web Speech recognition.
// Knows nothing about the DOM, the chat input or the store: callers pass onText/onState.
// lib.dom.d.ts ships no SpeechRecognition constructor, so the narrow shapes are declared here
// and every capability is feature-checked at run time.

/** Recognise on the device only (no audio leaves the machine). The one place the mode lives. */
export const ON_DEVICE = true;
/** Dictation language. */
export const LANG = "en-US";

/** @typedef {"unsupported" | "needs-download" | "downloading" | "ready" | "listening" | "denied"} DictationState */
/** @typedef {"available" | "downloadable" | "downloading" | "unavailable"} Availability */

/**
 * @typedef {object} Recognition
 * @property {string} lang
 * @property {boolean} continuous
 * @property {boolean} interimResults
 * @property {boolean} processLocally
 * @property {((event: SpeechRecognitionEvent) => void) | null} onresult
 * @property {((event: SpeechRecognitionErrorEvent) => void) | null} onerror
 * @property {(() => void) | null} onend
 * @property {() => void} start
 * @property {() => void} stop
 */

/**
 * @typedef {object} RecognitionCtor
 * @property {(options: { langs: string[], processLocally: boolean }) => Promise<Availability>} [available]
 * @property {(options: { langs: string[], processLocally: boolean }) => Promise<boolean>} [install]
 */

/** @typedef {RecognitionCtor & (new () => Recognition)} RecognitionClass */

/**
 * @typedef {object} DictationEnv
 * @property {unknown} [SpeechRecognition]
 */

const REASON_OLD = "Dictation needs Chrome 139 or newer.";
const REASON_LANG = "On-device dictation is not available for English on this device.";
const REASON_INSTALL = "The dictation language pack could not be downloaded.";
const REASON_CHECK = "Dictation could not check whether speech recognition is available.";
const REASON_DENIED =
  "Microphone access was blocked. Allow it in the browser, then reload the page.";

/**
 * @param {unknown} ctor
 * @returns {ctor is RecognitionClass}
 */
function isRecognitionClass(ctor) {
  if (typeof ctor !== "function") return false;
  const statics = /** @type {RecognitionCtor} */ (ctor);
  return typeof statics.available === "function" && typeof statics.install === "function";
}

/**
 * Splits the whole result list of this hold into final and interim text.
 * @param {SpeechRecognitionResultList} results
 */
function collectText(results) {
  /** @type {string[]} */ const finals = [];
  /** @type {string[]} */ const interims = [];
  for (let i = 0; i < results.length; i++) {
    const result = results[i];
    if (!result) continue;
    const transcript = result[0]?.transcript ?? "";
    (result.isFinal ? finals : interims).push(transcript);
  }
  return { final: finals.join(""), interim: interims.join("") };
}

/**
 * @param {{
 *   onText: (text: { final: string, interim: string }) => void,
 *   onState: (state: DictationState, reason?: string) => void,
 *   env?: object,
 * }} options
 */
export function createDictation({ onText, onState, env = globalThis }) {
  const ctor = /** @type {DictationEnv} */ (env).SpeechRecognition;
  /** @type {DictationState} */ let state = "unsupported";
  /** @type {Recognition | null} */ let current = null;
  /** The recognition release() already called stop() on. */
  /** @type {Recognition | null} */ let stopRequested = null;

  /**
   * @param {DictationState} next
   * @param {string} [reason]
   */
  function setState(next, reason) {
    state = next;
    onState(next, reason);
  }

  async function init() {
    if (!isRecognitionClass(ctor) || !ctor.available) {
      setState("unsupported", REASON_OLD);
      return;
    }
    try {
      const availability = await ctor.available({ langs: [LANG], processLocally: ON_DEVICE });
      if (availability === "available") setState("ready");
      // "downloading" here has nothing that would resolve it; a press calls install(),
      // which resolves true once the pack is installed or finishes installing (MDN).
      else if (availability === "downloadable" || availability === "downloading") {
        setState("needs-download");
      } else setState("unsupported", REASON_LANG);
    } catch {
      setState("unsupported", REASON_CHECK);
    }
  }

  /** @param {RecognitionClass} Ctor */
  function download(Ctor) {
    if (!Ctor.install) return;
    // Called synchronously inside press: install() needs the user's click activation.
    // Chrome resolves false and downloads nothing without processLocally (MDN says it has
    // no effect here; Chrome differs) — measured in Chrome 158, 2026-11-30.
    const pending = Ctor.install({ langs: [LANG], processLocally: ON_DEVICE });
    setState("downloading");
    pending.then(
      (ok) => {
        if (ok) setState("ready");
        else setState("unsupported", `${REASON_INSTALL} Chrome refused the request.`);
      },
      /** @param {unknown} err */
      (err) => {
        const said = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
        setState("unsupported", `${REASON_INSTALL} Chrome said: ${said.replace(/\s+/g, " ")}`);
      },
    );
  }

  /** @param {RecognitionClass} Ctor */
  function listen(Ctor) {
    const rec = new Ctor();
    current = rec;
    rec.lang = LANG;
    rec.continuous = true;
    rec.interimResults = true;
    rec.processLocally = ON_DEVICE;
    rec.onresult = (event) => {
      if (rec === current) onText(collectText(event.results));
    };
    rec.onerror = (event) => {
      if (rec !== current) return;
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setState("denied", REASON_DENIED);
      } else if (event.error === "language-not-supported") {
        setState("unsupported", REASON_LANG);
      }
      // no-speech, aborted and the rest: the end event brings the state back to ready.
    };
    rec.onend = () => {
      if (rec !== current) return;
      current = null;
      if (state === "listening") setState("ready");
    };
    setState("listening");
    try {
      rec.start();
    } catch {
      // e.g. InvalidStateError: no session started, so no end event will come.
      current = null;
      setState("ready");
    }
  }

  function press() {
    if (!isRecognitionClass(ctor)) return;
    if (state === "needs-download") download(ctor);
    else if (state === "ready") listen(ctor);
  }

  function release() {
    if (state !== "listening" || !current || stopRequested === current) return;
    // One stop() per recognition: an outside change and the pointer-up can both release.
    stopRequested = current;
    try {
      current.stop();
    } catch {
      // A browser may throw on stop() and then send no end event: settle here, as a failed start does.
      current = null;
      setState("ready");
    }
  }

  return { init, press, release };
}

/**
 * Replaces the selection with `text`, padding with one space where it would touch a word.
 * @param {string} value
 * @param {number} selStart
 * @param {number} selEnd
 * @param {string} text
 * @returns {{ value: string, caret: number }}
 */
export function insertAt(value, selStart, selEnd, text) {
  const before = value.slice(0, selStart);
  const after = value.slice(selEnd);
  if (text === "") return { value: before + after, caret: before.length };
  const lead = before.length > 0 && !/\s/.test(before.slice(-1)) ? " " : "";
  const trail = after.length > 0 && !/\s/.test(after.slice(0, 1)) ? " " : "";
  const inserted = before + lead + text;
  return { value: inserted + trail + after, caret: inserted.length };
}
