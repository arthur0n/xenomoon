// Other features put text into the composer without knowing the component (fill and
// append). DOM-free: the text rules, and a
// one-listener request channel that keeps requests made while no composer is mounted.

/** @typedef {{ kind: "fill" | "append", text: string }} ComposerRequest */
/** @typedef {(req: ComposerRequest) => void} ComposerListener */

/** Fill replaces the text. @param {string} _prev @param {string} text */
export const filled = (_prev, text) => text;

/** Append joins with one space, or is the whole text when the box is empty.
 * @param {string} prev @param {string} text */
export const appended = (prev, text) => (prev ? `${prev} ${text}` : text);

/** The text a request leaves in a box that held `prev`.
 * @param {string} prev @param {ComposerRequest} req @returns {string} */
export const applyRequest = (prev, req) =>
  req.kind === "append" ? appended(prev, req.text) : filled(prev, req.text);

/** The page text the box holds after a request turned `prev` into `next` (#319): `next` when the
 * whole box is page-written (a fill; an append to an empty box or to page text `kept`), else null
 * (the owner's own words are in it). A message sent while the box is exactly this text is marked
 * `built` (sendComposer), so the server never keeps it as the owner's typed request.
 * @param {string} prev @param {ComposerRequest} req @param {string} next @param {string | null} kept
 * @returns {string | null} */
export const pageTextAfter = (prev, req, next, kept) =>
  req.kind === "fill" || !prev.trim() || prev === kept ? next : null;

/** A channel: requests go to the one current listener, or wait (in order) until one subscribes.
 * Each request is delivered once: the first subscriber drains the queue. */
export function makeComposerChannel() {
  /** @type {ComposerRequest[]} */
  let pending = [];
  /** @type {ComposerListener | null} */
  let listener = null;

  /** @param {ComposerRequest} req */
  const request = (req) => {
    if (listener) listener(req);
    else pending.push(req);
  };

  return {
    /** @param {string} text */
    fillComposer: (text) => {
      request({ kind: "fill", text });
    },
    /** @param {string} text */
    appendToComposer: (text) => {
      request({ kind: "append", text });
    },
    /** @param {ComposerListener} fn @returns {() => void} unsubscribe */
    onComposerRequest(fn) {
      listener = fn;
      const queued = pending;
      pending = [];
      for (const req of queued) fn(req);
      return () => {
        if (listener === fn) listener = null;
      };
    },
  };
}

const channel = makeComposerChannel();
export const { fillComposer, appendToComposer, onComposerRequest } = channel;
