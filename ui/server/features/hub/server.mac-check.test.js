// GET /api/hub/mac-check and the view's macCheck (#260) over a real port-0 hub with a fake feed
// source and a fake check (no claude, no ~/.xenomoon).
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeHubFeed, makeHubHandler, makeHubStream, startHubServer } from "./server.js";
import { ask } from "./hub-test-http.js";

const AT = "2026-12-25T12:00:00.000Z";
const CHECK = { state: /** @type {const} */ ("new"), checkedAt: AT, news: 3 };

/** A hub with `macCheck` given (or not) to the handler. @param {import("node:test").TestContext} t
 * @param {{ report: () => string | null } | undefined} macCheck */
async function hub(t, macCheck) {
  const load = () => ({ rows: [], errors: [] });
  const feed = makeHubFeed({
    load,
    aggregate: async () => ({ rows: [], at: AT }),
    buildId: () => null,
    macCheck: () => CHECK,
  });
  const noop = async () => ({ ok: true, code: 200, state: /** @type {const} */ ("off") });
  const deps = {
    load,
    feed,
    stream: makeHubStream(feed),
    lifecycle: { start: noop, stop: noop },
    ownHost: "",
    ...(macCheck ? { macCheck } : {}),
  };
  const started = await startHubServer({ handler: makeHubHandler(deps), port: 0 });
  t.after(() => {
    feed.stop();
    started.server.close();
  });
  const port = Number(new URL(started.address).port);
  deps.ownHost = `127.0.0.1:${port}`;
  return { base: started.address, port, host: deps.ownHost };
}

test("GET mac-check: the report as text/plain, nosniff, no-store; 404 without one; the guard first", async (t) => {
  /** @type {string | null} */
  let report = "Mac check, 2026-12-25\nResult: good\n";
  const { base, port, host } = await hub(t, { report: () => report });
  const ok = await fetch(`${base}/api/hub/mac-check`);
  assert.deepEqual(
    [
      ok.status,
      ok.headers.get("content-type"),
      ok.headers.get("x-content-type-options"),
      ok.headers.get("cache-control"),
      await ok.text(),
    ],
    [200, "text/plain; charset=utf-8", "nosniff", "no-store", report],
  );
  const refused = await ask(port, "/api/hub/mac-check", { host, origin: "http://evil.test" });
  assert.equal(refused.status, 403);
  report = null;
  assert.equal((await fetch(`${base}/api/hub/mac-check`)).status, 404);
  const without = await hub(t, undefined);
  assert.equal((await fetch(`${without.base}/api/hub/mac-check`)).status, 404, "no check given");
});

test("the hub view carries the feed's macCheck", async (t) => {
  const { base } = await hub(t, undefined);
  /** @type {unknown} */
  const json = await (await fetch(`${base}/api/hub/status`)).json();
  assert.deepEqual(/** @type {{ macCheck?: unknown }} */ (json).macCheck, CHECK);
});
