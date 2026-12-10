// makeHubFeed's onRowChange (#91): it hears each entry the watcher stores, and a
// listener that throws or rejects never changes what the page hears. Fake project from the
// watcher harness; the feed is driven by refresh only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { makeHubFeed } from "./server.js";
import { fakeProject, IDLE, next, on } from "./watcher-test-support.js";

const ID = "a".repeat(16);
const WAITING = { ...IDLE, state: "waiting", lastLine: "ok to deploy?" };

/** A feed over one "on" row on a fake project; `pages` records the row's status state at each page
 * event, `calls` the onRowChange calls. The project then starts to wait.
 * @param {import("node:test").TestContext} t
 * @param {((id: string, entry: unknown) => unknown) | undefined} onRowChange */
async function waitingFeed(t, onRowChange) {
  const project = await fakeProject(t);
  const row = /** @type {import("./rows.js").HubRow} */ (
    /** @type {unknown} */ (on(ID, project.port))
  );
  const feed = makeHubFeed({
    load: () => ({ rows: [row], errors: [] }),
    aggregate: async (rows) => ({ rows: /** @type {any} */ (rows), at: "t" }),
    ...(onRowChange ? { onRowChange } : {}),
  });
  t.after(() => {
    feed.stop();
  });
  /** @type {(string | undefined)[]} */
  const pages = [];
  const em = new EventEmitter();
  const state = () => feed.view().rows[0]?.status?.state;
  feed.subscribe(() => {
    pages.push(state());
    em.emit("page");
  });
  const until = async (/** @type {string} */ want) => {
    while (state() !== want) await next(em, "page");
  };
  await feed.refresh();
  await until("idle");
  project.send(WAITING);
  await until("waiting");
  return { pages };
}

test("a row whose project starts to wait reaches onRowChange with its id and stream entry", async (t) => {
  /** @type {[string, unknown][]} */
  const calls = [];
  const { pages } = await waitingFeed(t, (id, entry) => {
    calls.push([id, entry]);
  });
  assert.deepEqual(calls, [
    [ID, { kind: "stream", status: IDLE }],
    [ID, { kind: "stream", status: WAITING }],
  ]);
  assert.equal(pages.at(-1), "waiting");
});

test("with or without onRowChange the page hears the same events in the same order", async (t) => {
  const without = await waitingFeed(t, undefined);
  const withListener = await waitingFeed(t, () => {});
  assert.deepEqual(withListener.pages, without.pages);
  assert.deepEqual(without.pages, [undefined, "idle", "waiting"]);
});

for (const [kind, listener] of /** @type {const} */ ([
  [
    "throws",
    () => {
      throw new Error("listener broke");
    },
  ],
  ["rejects", () => Promise.reject(new Error("listener rejected"))],
])) {
  test(`a listener that ${kind} leaves the page feed whole and makes no unhandled rejection`, async (t) => {
    /** @type {unknown[]} */
    const unhandled = [];
    const onUnhandled = (/** @type {unknown} */ why) => unhandled.push(why);
    process.on("unhandledRejection", onUnhandled);
    t.after(() => {
      process.off("unhandledRejection", onUnhandled);
    });
    const { pages } = await waitingFeed(t, listener);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(pages, [undefined, "idle", "waiting"]);
    assert.deepEqual(unhandled, []);
  });
}
