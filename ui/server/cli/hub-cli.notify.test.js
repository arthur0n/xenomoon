// runHub and the notifier (#91), with a fake makeNotifier so no test runs osascript: the switch
// XENOMOON_HUB_NOTIFY, the listener reaching a project that starts to wait, and stop() run once on
// the server-close path and on the signal path (its handler is called directly, never signalled).
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runHub } from "./hub.js";
import { STREAM_PATH } from "../features/hub/watcher.js";
import { withDeadline } from "../core/http/test-deadline.js";

/** A fake makeNotifier: records each call's options, each onRowChange call and each stop(). */
function fakeNotifier() {
  /** @type {unknown[]} */
  const made = [];
  /** @type {[string, unknown][]} */
  const rows = [];
  /** @type {(() => void)[]} */
  const waiters = [];
  /** @type {{ title: string, body: string }[]} */
  const announced = [];
  let stops = 0;
  /** @type {import("../features/hub/notifier.js").makeNotifier} */
  const make = (options) => {
    made.push(options);
    return {
      onRowChange: (id, entry) => {
        rows.push([id, entry]);
        waiters.splice(0).forEach((w) => {
          w();
        });
        return Promise.resolve();
      },
      announce: (text) => {
        announced.push(text);
        return Promise.resolve(true);
      },
      stop: () => {
        stops += 1;
      },
    };
  };
  return { make, made, rows, waiters, announced, stops: () => stops };
}

/** @param {import("node:test").TestContext} t @param {Partial<import("./hub.js").HubOptions>} extra */
async function hub(t, extra) {
  const started = await runHub({
    port: 0,
    load: () => ({ rows: [], errors: [] }),
    log: () => {},
    exit: () => {},
    ...extra,
  });
  assert.ok(started);
  const closed = () =>
    new Promise((r) => {
      if (started.server.listening) started.server.close(r);
      else r(undefined);
    });
  t.after(closed);
  return { ...started, closed };
}

test("runHub builds the notifier on by default and off with XENOMOON_HUB_NOTIFY=0", async (t) => {
  const saved = process.env.XENOMOON_HUB_NOTIFY;
  t.after(() => {
    if (saved === undefined) delete process.env.XENOMOON_HUB_NOTIFY;
    else process.env.XENOMOON_HUB_NOTIFY = saved;
  });
  const fake = fakeNotifier();
  for (const value of [undefined, "0", "1"]) {
    if (value === undefined) delete process.env.XENOMOON_HUB_NOTIFY;
    else process.env.XENOMOON_HUB_NOTIFY = value;
    await hub(t, { makeNotifier: fake.make });
  }
  assert.deepEqual(fake.made, [{ enabled: true }, { enabled: false }, { enabled: true }]);
});

/** A project serving /api/status and its stream with one status, in a real folder.
 * @param {import("node:test").TestContext} t @param {object} patch */
async function project(t, patch) {
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "hub-notify-")));
  const status = {
    name: "alpha",
    path: dir,
    state: "waiting",
    sessions: 1,
    lastLine: "ok?",
    ...patch,
  };
  const server = http.createServer((req, res) => {
    if (req.url === STREAM_PATH) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(`data: ${JSON.stringify(status)}\n\n`);
    } else {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(status));
    }
  });
  await new Promise((r) => {
    server.listen(0, "127.0.0.1", () => {
      r(undefined);
    });
  });
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const port = /** @type {import("node:net").AddressInfo} */ (server.address()).port;
  const row = {
    id: "w".repeat(16),
    install: "/tmp/install-w",
    name: "alpha",
    project: dir,
    port,
    domain: null,
  };
  return { row, status };
}

test("a project that waits reaches the notifier's listener; closing the server stops it once", async (t) => {
  const fake = fakeNotifier();
  const { row, status } = await project(t, {});
  const heard = withDeadline("the notifier's listener", (resolve) => {
    fake.waiters.push(resolve);
  });
  const { closed } = await hub(t, {
    makeNotifier: fake.make,
    load: () => ({ rows: [row], errors: [] }),
  });
  await heard;
  assert.deepEqual(fake.rows[0], [row.id, { kind: "stream", status }]);
  await closed();
  assert.equal(fake.stops(), 1);
});

/** A fake makeMacCheck (#260): records its options, start and stop; its view and report are fixed. */
function fakeMacCheck() {
  /** @type {{ onChange?: () => void, announce?: import("../features/hub/mac-check.js").Announce }[]} */
  const made = [];
  const calls = { start: 0, stop: 0 };
  const view = {
    state: /** @type {const} */ ("ok"),
    checkedAt: "2026-12-25T12:00:00.000Z",
    news: 0,
  };
  /** @type {import("../features/hub/mac-check.js").makeMacCheck} */
  const make = (options = {}) => {
    made.push(options);
    return {
      start: () => void (calls.start += 1),
      stop: () => void (calls.stop += 1),
      round: () => Promise.resolve(),
      view: () => view,
      report: () => "the report",
    };
  };
  return { make, made, calls, view };
}

/** The status view's macCheck. @param {string} address @returns {Promise<unknown>} */
async function macCheckOf(address) {
  /** @type {unknown} */
  const json = await (await fetch(`${address}/api/hub/status`)).json();
  return /** @type {{ macCheck?: unknown }} */ (json).macCheck;
}

test("runHub without makeMacCheck (every other test) runs no Mac check: macCheck null, no report", async (t) => {
  const { address } = await hub(t, {});
  assert.equal(await macCheckOf(address), null);
  assert.equal((await fetch(`${address}/api/hub/mac-check`)).status, 404);
});

test("runHub starts the given Mac check after listen, shows it, serves its report and stops it on close; off with XENOMOON_HUB_MAC_CHECK=0", async (t) => {
  const saved = process.env.XENOMOON_HUB_MAC_CHECK;
  t.after(() => {
    if (saved === undefined) delete process.env.XENOMOON_HUB_MAC_CHECK;
    else process.env.XENOMOON_HUB_MAC_CHECK = saved;
  });
  delete process.env.XENOMOON_HUB_MAC_CHECK;
  const fake = fakeMacCheck();
  let loads = 0;
  const load = () => {
    loads += 1;
    return { rows: [], errors: [] };
  };
  const { address, closed } = await hub(t, { makeMacCheck: fake.make, load });
  assert.deepEqual([fake.made.length, fake.calls.start], [1, 1]);
  assert.deepEqual(await macCheckOf(address), fake.view);
  assert.equal(await (await fetch(`${address}/api/hub/mac-check`)).text(), "the report");
  const before = loads;
  fake.made[0]?.onChange?.();
  await withDeadline("the feed to read again", (resolve) => {
    const tick = () => {
      if (loads > before) resolve(undefined);
      else setImmediate(tick);
    };
    tick();
  });
  await closed();
  assert.equal(fake.calls.stop, 1);
  process.env.XENOMOON_HUB_MAC_CHECK = "0";
  await hub(t, { makeMacCheck: fake.make });
  assert.equal(fake.made.length, 1, "not built when off");
});

test("the Mac check's messages go through the notifier's announce; without a notifier they are not shown (false)", async (t) => {
  const saved = process.env.XENOMOON_HUB_MAC_CHECK;
  t.after(() => {
    if (saved === undefined) delete process.env.XENOMOON_HUB_MAC_CHECK;
    else process.env.XENOMOON_HUB_MAC_CHECK = saved;
  });
  delete process.env.XENOMOON_HUB_MAC_CHECK;
  const notifier = fakeNotifier();
  const check = fakeMacCheck();
  await hub(t, { makeNotifier: notifier.make, makeMacCheck: check.make });
  const text = { title: "Mac check failed", body: "b" };
  assert.equal(await check.made[0]?.announce?.(text), true);
  assert.deepEqual(notifier.announced, [text]);
  const alone = fakeMacCheck();
  await hub(t, { makeMacCheck: alone.make });
  assert.equal(await alone.made[0]?.announce?.(text), false);
});

test("SIGTERM's handler stops the notifier once, also after the server's close", async (t) => {
  const fake = fakeNotifier();
  const before = new Set(process.listeners("SIGTERM"));
  /** @type {number[]} */
  const codes = [];
  /** @type {() => void} */
  let markExited = () => {};
  const exited = withDeadline("the hub to exit", (resolve) => {
    markExited = resolve;
  });
  const exit = (/** @type {number} */ c) => {
    codes.push(c);
    markExited();
  };
  await hub(t, { makeNotifier: fake.make, exit });
  const handler = process.listeners("SIGTERM").find((l) => !before.has(l));
  assert.ok(handler);
  handler("SIGTERM");
  assert.equal(fake.stops(), 1, "closeHub stops the notifier before the server closes");
  await exited;
  assert.deepEqual([codes, fake.stops()], [[0], 1]);
  assert.equal(process.listeners("SIGTERM").includes(handler), false);
});
