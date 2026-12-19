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
  const { sessionList: list, alerts } = /** @type {Record<string, unknown>} */ (rest);
  return {
    ...rest,
    ...(Array.isArray(list) ? { sessionList: list.map(entryWithoutConversation) } : {}),
    ...(Array.isArray(alerts) ? { alerts: alerts.map(alertKeyOnly) } : {}),
  };
}

/** An alert (#216) keeps its key only: its text is the owner's question or to-do.
 * @param {unknown} alert @returns {unknown} */
function alertKeyOnly(alert) {
  return { key: /** @type {{ key?: unknown } | null} */ (alert)?.key };
}

/** Any request carrying an Origin (allowed or not) gets the payload, and each `sessionList` entry
 * (#156), minus `lastLine`, `activity` and `waiting` (file names, command text, card text), and
 * each `alerts` entry (#216) with its key only: the
 * trusted hub origin becomes config in #63; until then
 * no cross-origin page reads conversation text.
 * "Carrying" is the header's presence, not its truthiness: node gives `Origin:` with no value as
 * `""`, and that request is redacted too. The one home of the rule for `/api/status` and its stream.
 * @param {import("node:http").IncomingHttpHeaders} headers @param {unknown} payload @returns {unknown} */
export function redactFor(headers, payload) {
  return headers.origin !== undefined ? redacted(payload) : payload;
}
