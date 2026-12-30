// A session's board identity (#327): its SDK session id, never its key. A tool is built before the
// SDK names a new session, so it gets a reader of the id (`() => ls.id`), read at each call; a test
// may give the id itself. The board's `session`, `flow.session` and `askedBy` hold this id.

/** The id itself, a reader of it, or none. @typedef {string | (() => string | null | undefined) | undefined} SessionRef */

/** The session id `ref` gives now; undefined when none (no session, or the SDK has not named it yet).
 * @param {SessionRef} ref @returns {string | undefined} */
export function sessionNow(ref) {
  const id = typeof ref === "function" ? ref() : ref;
  return id === "" ? undefined : (id ?? undefined);
}
