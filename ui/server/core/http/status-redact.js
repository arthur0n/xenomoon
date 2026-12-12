// The status redaction rule (#60/#92), alone in a pure file that imports nothing, so the HTTP
// handlers that apply it do not load config.js (which reads disk at import).

/** @param {unknown} payload @returns {unknown} */
function withoutConversation(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const {
    lastLine: _line,
    activity: _activity,
    ...rest
  } = /** @type {Record<string, unknown>} */ (payload);
  return rest;
}

/** A `sessionList` entry also loses its card text. @param {unknown} entry @returns {unknown} */
function entryWithoutConversation(entry) {
  const rest = withoutConversation(entry);
  if (!rest || typeof rest !== "object") return rest;
  const { waiting: _waiting, ...kept } = /** @type {Record<string, unknown>} */ (rest);
  return kept;
}

/** @param {unknown} payload @returns {unknown} */
function redacted(payload) {
  const rest = withoutConversation(payload);
  if (!rest || typeof rest !== "object") return rest;
  const list = /** @type {Record<string, unknown>} */ (rest).sessionList;
  return Array.isArray(list) ? { ...rest, sessionList: list.map(entryWithoutConversation) } : rest;
}

/** Any request carrying an Origin (allowed or not) gets the payload, and each `sessionList` entry
 * (#156), minus `lastLine`, `activity` and `waiting` (file names, command text, card text): the
 * trusted hub origin becomes config in #63; until then
 * no cross-origin page reads conversation text.
 * "Carrying" is the header's presence, not its truthiness: node gives `Origin:` with no value as
 * `""`, and that request is redacted too. The one home of the rule for `/api/status` and its stream.
 * @param {import("node:http").IncomingHttpHeaders} headers @param {unknown} payload @returns {unknown} */
export function redactFor(headers, payload) {
  return headers.origin !== undefined ? redacted(payload) : payload;
}
