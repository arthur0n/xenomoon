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
      stop: () => {
        stops += 1;
      },
    };
  };
  return { make, made, rows, waiters, stops: () => stops };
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
