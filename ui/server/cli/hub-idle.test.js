// hub-idle.js with a fake hub (injected request), a fake sleep and an in-memory target list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileStore, runContinue, runIdle } from "./hub-idle.js";

/** @typedef {import("./hub-idle.js").Answer} Answer */
/** @typedef {import("./hub-idle.js").Target} Target */

/** A row of a new hub: on, idle-capable. @param {string} id @param {Record<string, unknown>} [extra] */
const row = (id, extra = {}) => ({
  id,
  name: id,
  state: "on",
  paused: true,
  running: 0,
  idleSupported: true,
  ...extra,
});
/** @param {unknown[]} rows @param {unknown[]} [errors] @returns {Answer} */
const view = (rows, errors = []) => ({ status: 200, body: { rows, errors, at: "t" } });

/**
 * A fake hub: each status read takes the next answer (the last one repeats); a POST answers
 * `post(route)` or `{ ok: true }`. Every call is recorded.
 * @param {{ reads: (Answer | Error)[], post?: (route: string) => Answer | Error, env?: Record<string, string>, stored?: Target[] | null }} o
 */
function fakeHub({ reads, post, env = {}, stored = null }) {
  /** @type {string[]} */
  const calls = [];
  /** @type {string[]} */
  const lines = [];
  let sleeps = 0;
  /** @type {{ list: Target[] | null, cleared: boolean }} */
  const store = { list: stored, cleared: false };
  let read = 0;
  return {
    calls,
    lines,
    store,
    sleeps: () => sleeps,
    deps: {
      /** @param {"GET" | "POST"} method @param {string} route */
      request: async (method, route) => {
        calls.push(`${method} ${route}`);
        const ans =
          method === "GET"
            ? reads[Math.min(read++, reads.length - 1)]
            : (post?.(route) ?? { status: 200, body: { ok: true } });
        if (ans instanceof Error) throw ans;
        return /** @type {Answer} */ (ans);
      },
      // A wait that never ends fails the test instead of hanging it.
      sleep: async () => {
        sleeps += 1;
        if (sleeps > 20) throw new Error("waited forever");
      },
      /** @param {string} line */
      log: (line) => lines.push(line),
      env,
      store: {
        read: () => store.list,
        /** @param {Target[]} t */
        write: (t) => {
          store.list = t;
        },
        clear: () => {
          store.cleared = true;
        },
      },
    },
  };
}

test("idle refuses inside a project session, exit 2, before any request", async () => {
  const hub = fakeHub({ reads: [view([row("a")])], env: { XENOMOON_PROJECT_SESSION: "1" } });
  assert.equal(await runIdle(hub.deps), 2);
  assert.deepEqual(hub.calls, []);
  assert.match(hub.lines.join("\n"), /terminal outside the hub/);
});

test("idle: every target idle on the first poll -> exit 0, all idle with the rows", async () => {
  const hub = fakeHub({ reads: [view([row("a"), row("b"), row("c", { state: "off" })])] });
  assert.equal(await runIdle(hub.deps), 0);
  assert.equal(hub.lines.at(-1), "all idle, safe to install: a, b");
  assert.deepEqual(hub.store.list, [
    { id: "a", name: "a" },
    { id: "b", name: "b" },
  ]);
  assert.ok(!hub.calls.includes("POST /api/hub/rows/c/idle"));
});

test("idle: a target with running 2 then 0 waits, re-sends idle each poll, exits 0", async () => {
  const hub = fakeHub({
    reads: [
      view([row("a", { paused: false, running: 2 })]),
      view([row("a", { running: 2 })]),
      view([row("a", { running: 0 })]),
    ],
  });
  assert.equal(await runIdle(hub.deps), 0);
  assert.equal(hub.calls.filter((c) => c === "POST /api/hub/rows/a/idle").length, 3);
  assert.equal(hub.sleeps(), 2);
  assert.match(hub.lines[0] ?? "", /^pausing: 1 of 1 not idle yet: a \(2 running\)/);
});

test("idle: a row whose turn waits on a card says so; a working row keeps its text", async () => {
  const carded = row("alpha-app", { running: 2, status: { state: "waiting", cardOpen: true } });
  const working = row("b", { running: 1, status: { state: "working" } });
  const hub = fakeHub({
    reads: [view([row("alpha-app"), row("b")]), view([carded, working]), view([row("alpha-app"), row("b")])], // prettier-ignore
  });
  await runIdle(hub.deps);
  assert.equal(
    hub.lines[0],
    "pausing: 2 of 2 not idle yet: alpha-app (2 running, waiting for your answer on a card), b (1 running)",
  );
});

test("idle: all idle must hold on two polls in a row; a running poll between resets the count", async () => {
  const idle = view([row("a")]);
  const busy = view([row("a", { running: 1 })]);
  // The first read only finds the targets; the polls after it are idle, busy, idle, idle.
  const hub = fakeHub({ reads: [idle, idle, busy, idle, idle] });
  assert.equal(await runIdle(hub.deps), 0);
  assert.equal(hub.calls.filter((c) => c.startsWith("GET")).length, 5);
  // A single idle poll followed by running does not exit.
  const once = fakeHub({ reads: [idle, idle, busy] });
  await assert.rejects(runIdle(once.deps), /waited forever/); // the fake's sleep ends the wait
  assert.ok(!once.lines.some((l) => /safe to install/.test(l)));
});

test("idle: a go idle answer other than 200 or 404, or an unreadable one -> exit 2 naming the row", async () => {
  for (const ans of [
    { status: 500, body: { error: "x" } },
    { status: 200, body: null },
    { status: 200, body: { ok: false } },
    new Error("ECONNRESET"),
  ]) {
    const hub = fakeHub({ reads: [view([row("a")])], post: () => ans });
    assert.equal(await runIdle(hub.deps), 2, JSON.stringify(ans));
    assert.match(hub.lines.at(-1) ?? "", /\ba\b/);
    assert.ok(!hub.lines.some((l) => /safe to install/.test(l)));
  }
});

test("idle: an ok:false refusal is waited on; an older project server's answer -> exit 2", async () => {
  let n = 0;
  const held = fakeHub({
    reads: [view([row("a")])],
    post: () => (n++ ? { status: 200, body: { ok: true } } : { status: 200, body: { ok: false, reason: "not on (held)" } }), // prettier-ignore
  });
  assert.equal(await runIdle(held.deps), 0);
  const old = fakeHub({
    reads: [view([row("a")])],
    post: () => ({ status: 200, body: { ok: false, row: "a", reason: "go idle not supported (older version)" } }), // prettier-ignore
  });
  assert.equal(await runIdle(old.deps), 2);
  assert.match(old.lines.at(-1) ?? "", /project server too old for go idle: a/);
});

test("idle: an unknown state (running null) and a held target are waited on", async () => {
  const hub = fakeHub({
    reads: [
      view([row("a"), row("b")]),
      view([row("a", { running: null }), row("b", { state: "held" })]),
      view([row("a"), row("b")]),
    ],
  });
  assert.equal(await runIdle(hub.deps), 0);
  assert.equal(hub.sleeps(), 2);
  assert.match(hub.lines[0] ?? "", /a \(state unknown\), b \(held\)/);
});

test("idle: an older hub (404 on the idle route) -> exit 2 naming it", async () => {
  const hub = fakeHub({
    reads: [view([row("a")])],
    post: () => ({ status: 404, body: { error: "not found" } }),
  });
  assert.equal(await runIdle(hub.deps), 2);
  assert.match(hub.lines.at(-1) ?? "", /hub is older/);
});

test("idle: an older hub (on row without idleSupported) -> exit 2", async () => {
  const hub = fakeHub({ reads: [view([{ id: "a", name: "a", state: "on" }])] });
  assert.equal(await runIdle(hub.deps), 2);
  assert.match(hub.lines.at(-1) ?? "", /hub is older/);
});

test("idle: an older project server -> exit 2 naming the row", async () => {
  const hub = fakeHub({
    reads: [view([row("a"), row("old", { idleSupported: false, paused: null, running: null })])],
  });
  assert.equal(await runIdle(hub.deps), 2);
  assert.match(hub.lines.at(-1) ?? "", /too old for go idle: old/);
});

test("idle: a target row gone from a later read -> exit 2, never dropped", async () => {
  const hub = fakeHub({ reads: [view([row("a"), row("b")]), view([row("a")])] });
  assert.equal(await runIdle(hub.deps), 2);
  assert.match(hub.lines.at(-1) ?? "", /gone from the hub: b/);
});

test("idle: a gone row answered on the idle route -> exit 2 naming it", async () => {
  const hub = fakeHub({
    reads: [view([row("a")])],
    post: () => ({ status: 404, body: { error: "unknown row" } }),
  });
  assert.equal(await runIdle(hub.deps), 2);
  assert.match(hub.lines.at(-1) ?? "", /gone from the hub: a/);
});

test("idle: a hub error, an unreachable hub or read errors -> exit 2, never success", async () => {
  for (const reads of [
    [{ status: 500, body: { error: "x" } }],
    [new Error("ECONNREFUSED")],
    [view([], [{ kind: "registry" }])],
    [{ status: 200, body: { rows: "no" } }],
    [view([row("a")]), new Error("ECONNREFUSED")],
  ]) {
    const hub = fakeHub({ reads });
    assert.equal(await runIdle(hub.deps), 2, JSON.stringify(reads));
    assert.ok(!hub.lines.some((l) => /safe to install/.test(l)));
  }
});

test("idle: zero rows on with a healthy hub answer -> exit 0, no project is on", async () => {
  const hub = fakeHub({ reads: [view([row("a", { state: "off" })])] });
  assert.equal(await runIdle(hub.deps), 0);
  assert.equal(hub.lines.at(-1), "no project is on: safe to install.");
  assert.deepEqual(hub.store.list, []);
});

test("continue: waits for a restarting row, then sends continue and clears the list", async () => {
  const hub = fakeHub({
    stored: [
      { id: "a", name: "a" },
      { id: "b", name: "b" },
    ],
    reads: [view([row("a"), row("b", { state: "off" })]), view([row("a"), row("b")])],
  });
  assert.equal(await runContinue(hub.deps), 0);
  assert.equal(hub.sleeps(), 1);
  assert.deepEqual(
    hub.calls.filter((c) => c.startsWith("POST")),
    ["POST /api/hub/rows/a/continue", "POST /api/hub/rows/b/continue"],
  );
  assert.equal(hub.calls.indexOf("POST /api/hub/rows/a/continue"), 2);
  assert.equal(hub.lines.at(-1), "continued: a, b");
  assert.ok(hub.store.cleared);
});

test("continue: a row not ok -> exit 1 naming it, the list stays", async () => {
  const hub = fakeHub({
    stored: [
      { id: "a", name: "a" },
      { id: "b", name: "b" },
    ],
    reads: [view([row("a"), row("b")])],
    post: (route) =>
      route.includes("/b/")
        ? { status: 409, body: { ok: false, reason: "not this project" } }
        : { status: 200, body: { ok: true } },
  });
  assert.equal(await runContinue(hub.deps), 1);
  assert.match(hub.lines.at(-1) ?? "", /not confirmed for: b \(not this project\)/);
  assert.ok(!hub.store.cleared);
});

test("continue: no list from idle -> exit 2, nothing sent", async () => {
  const hub = fakeHub({ reads: [view([row("a")])] });
  assert.equal(await runContinue(hub.deps), 2);
  assert.deepEqual(hub.calls, []);
});

test("continue: a saved list with one invalid entry is refused whole -> exit 2, the file is kept", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-idle-targets-"));
  try {
    const file = path.join(dir, "idle-targets.json");
    const text = JSON.stringify({ targets: [{ id: "a", name: "a" }, { id: "b" }] });
    writeFileSync(file, text);
    const store = fileStore(file);
    assert.equal(store.read(), null);
    const hub = fakeHub({ reads: [view([row("a"), row("b")])] });
    assert.equal(await runContinue({ ...hub.deps, store }), 2);
    assert.deepEqual(hub.calls, []);
    assert.match(hub.lines.at(-1) ?? "", /continue each project from the hub/);
    assert.equal(readFileSync(file, "utf8"), text);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
