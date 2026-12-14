// The tab binding (tab-binding.js) against a fake window: the session message names the tab and
// rewrites the address; session_closed drops the name before any close, and closes only on "replaced".
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeTabBinding } from "./tab-binding.js";

/** A fake window at `href` that records name changes, replaceState calls and close calls in order.
 * @param {string} [href] */
function fakeWindow(href = "http://127.0.0.1:4100/") {
  /** @type {string[]} */
  const log = [];
  let name = "start";
  const win = {
    get name() {
      return name;
    },
    set name(v) {
      name = v;
      log.push(`name:${v}`);
    },
    location: { href },
    history: {
      state: null,
      /** @param {unknown} _s @param {string} _u @param {string} url */
      replaceState: (_s, _u, url) => {
        log.push(`url:${url}`);
      },
    },
    close: () => {
      log.push(`close:${name}`);
    },
  };
  return { win, log };
}

void test("session message: the tab takes the session's tab name and the address gets ?session=<key>", () => {
  const { win, log } = fakeWindow("http://127.0.0.1:4100/?resume=r1");
  makeTabBinding(win)({ type: "session", id: "r1", key: "k-1" });
  assert.equal(win.name, "xenomoon-session-k-1");
  assert.deepEqual(log, [
    "name:xenomoon-session-k-1",
    "url:http://127.0.0.1:4100/?resume=r1&session=k-1",
  ]);
});

void test("a later session message with the SDK id adds ?resume=<id> beside the key", () => {
  const { win, log } = fakeWindow();
  const bind = makeTabBinding(win);
  bind({ type: "session", id: null, key: "k-1" });
  bind({ type: "session", id: "sdk-9", key: "k-1" });
  assert.deepEqual(log.at(-1), "url:http://127.0.0.1:4100/?session=k-1&resume=sdk-9");
});

void test("another key with no SDK id yet drops the old ?resume; the same key keeps it", () => {
  const other = fakeWindow("http://127.0.0.1:4100/?session=k-old&resume=sdk-old");
  makeTabBinding(other.win)({ type: "session", id: null, key: "k-new" });
  assert.deepEqual(other.log.at(-1), "url:http://127.0.0.1:4100/?session=k-new");
  const same = fakeWindow("http://127.0.0.1:4100/?session=k-old&resume=sdk-old");
  makeTabBinding(same.win)({ type: "session", id: null, key: "k-old" });
  assert.deepEqual(same.log.at(-1), "url:http://127.0.0.1:4100/?session=k-old&resume=sdk-old");
  const noKey = fakeWindow("http://127.0.0.1:4100/?resume=sdk-old");
  makeTabBinding(noKey.win)({ type: "session", id: null, key: "k-new" });
  assert.deepEqual(noKey.log.at(-1), "url:http://127.0.0.1:4100/?resume=sdk-old&session=k-new");
});

void test("session message with no valid key changes nothing", () => {
  const { win, log } = fakeWindow();
  const bind = makeTabBinding(win);
  bind({ type: "session", id: null });
  bind({ type: "session", id: null, key: "a/b" });
  assert.deepEqual(log, []);
});

void test("session_closed replaced: the name is dropped first, then the tab closes", () => {
  const { win, log } = fakeWindow();
  const bind = makeTabBinding(win);
  bind({ type: "session", id: null, key: "k1" });
  log.length = 0;
  bind({ type: "session_closed", reason: "replaced" });
  assert.deepEqual(log, ["name:", "close:"]);
});

void test("session_closed stopped or gone: the name is dropped, the tab stays open", () => {
  for (const reason of /** @type {const} */ (["stopped", "gone"])) {
    const { win, log } = fakeWindow();
    makeTabBinding(win)({ type: "session_closed", reason });
    assert.deepEqual(log, ["name:"], reason);
  }
});
