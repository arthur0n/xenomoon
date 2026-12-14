// Binds the project page's tab to its session (#192): on the session message the tab takes the
// session's one tab name (sessionTabName, the name the hub's Open uses) and the address keeps
// ?session=<key>; on every session_closed the tab drops that name first, then closes itself when
// another tab took the session over ("replaced"). Called from pages/project/main.jsx's onMessage.
import { isSessionKey, sessionTabName } from "../../../lib/hub-sessions.js";

/** @typedef {import("../../../lib/types.js").ServerMsg} ServerMsg */
/** The parts of `window` the binding uses, injected so a test passes a fake.
 * @typedef {{
 *   name: string,
 *   location: { href: string },
 *   history: { state: unknown, replaceState: (state: unknown, unused: string, url: string) => void },
 *   close: () => void,
 * }} TabWindow */

/** @param {TabWindow} win @returns {(msg: ServerMsg) => void} */
export function makeTabBinding(win) {
  return (msg) => {
    if (msg.type === "session") {
      const key = msg.key;
      if (!isSessionKey(key)) return;
      win.name = sessionTabName(key);
      const url = new URL(win.location.href);
      const before = url.searchParams.get("session");
      const otherKey = before !== null && before !== key;
      url.searchParams.set("session", key);
      // The SDK id comes in a later session message; kept so a reload after a server restart resumes.
      // Another key with no id yet: the old ?resume belongs to the session this tab left.
      if (typeof msg.id === "string" && msg.id) url.searchParams.set("resume", msg.id);
      else if (otherKey) url.searchParams.delete("resume");
      win.history.replaceState(win.history.state, "", url.href);
      return;
    }
    if (msg.type === "session_closed") {
      win.name = "";
      if (msg.reason === "replaced") win.close();
    }
  };
}
