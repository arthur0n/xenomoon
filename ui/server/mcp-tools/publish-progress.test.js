// #200: the publish progress line over an injected clock and timer: start, stage changes, the
// 30 s renewal with the growing time, counts only for the current stage, nothing after done.
import { test } from "node:test";
import assert from "node:assert/strict";
import { makeProgress, RENEW_MS, spent } from "./publish-progress.js";

/** A progress over a fake clock; `tick` moves the clock and fires the interval when due. */
function rig() {
  /** @type {{ phase: string, text: string, runId?: string, agentId: string, label: string }[]} */
  const lines = [];
  let t = 1_000_000;
  /** @type {{ fn: () => void, ms: number, next: number } | null} */ let timer = null;
  let stopped = 0;
  const p = makeProgress({
    send: (m) => void lines.push(/** @type {(typeof lines)[number]} */ (/** @type {unknown} */ (m))), // prettier-ignore
    now: () => t,
    every: (fn, ms) => (timer = { fn, ms, next: t + ms }),
    stop: () => {
      timer = null;
      stopped++;
    },
    runId: "r1",
  });
  /** @param {number} ms */
  const tick = (ms) => {
    const end = t + ms;
    while (timer && timer.next <= end) {
      t = timer.next;
      timer.next += timer.ms;
      timer.fn();
    }
    t = end;
  };
  return { p, lines, tick, stops: () => stopped, texts: () => lines.map((l) => `${l.phase} ${l.text}`) }; // prettier-ignore
}

test("spent: seconds under a minute, else whole minutes", () => {
  assert.equal(spent(45_000), "45 s");
  assert.equal(spent(6 * 60_000 + 59_000), "6 min");
});

test("start on the first stage, progress on a change, renewed every 30 s with the growing time", () => {
  const r = rig();
  r.p.stage("push");
  r.tick(10_000);
  r.p.stage("ci-wait");
  r.tick(RENEW_MS * 2 + 5_000);
  assert.deepEqual(r.texts(), [
    "start push: 0 s",
    "progress ci-wait: 0 s",
    "progress ci-wait: 20 s",
    "progress ci-wait: 50 s",
  ]);
  r.tick(6 * 60_000);
  assert.equal(r.texts().at(-1), "progress ci-wait: 6 min");
  assert.ok(r.lines.every((l) => l.agentId === "publish" && l.label === "Publish" && l.runId === "r1")); // prettier-ignore
});

test("a count for the current stage shows; one for a stage already left is ignored", () => {
  const r = rig();
  r.p.stage("ci-wait");
  r.tick(6 * 60_000);
  r.p.count("ci-wait", "2/3 checks green");
  assert.equal(r.texts().at(-1), "progress ci-wait: 2/3 checks green, 6 min");
  r.p.stage("merge");
  const n = r.lines.length;
  r.p.count("ci-wait", "3/3 checks green");
  assert.equal(r.lines.length, n);
  r.tick(RENEW_MS);
  assert.equal(r.texts().at(-1), "progress merge: 30 s");
});

test("done is sent once, stops the timer; a count, a stage or a renewal after done sends nothing", () => {
  const r = rig();
  r.p.stage("ci-wait");
  r.tick(61_000);
  r.p.done();
  assert.equal(r.texts().at(-1), "done done: 1 min");
  assert.equal(r.stops(), 1);
  const n = r.lines.length;
  r.p.count("ci-wait", "1/3 checks green");
  r.p.stage("merge");
  r.p.done();
  r.tick(RENEW_MS * 3);
  assert.equal(r.lines.length, n);
});

test("no stage ran: done sends no line (no dangling start, no lone done)", () => {
  const r = rig();
  r.p.done();
  assert.deepEqual(r.lines, []);
});

test("a send that throws never reaches the caller: stage, count, the renewal and done go on", () => {
  /** @type {(() => void) | null} */ let renew = null;
  const p = makeProgress({
    send: () => {
      throw new Error("socket gone");
    },
    now: () => 0,
    every: (fn) => (renew = fn),
    stop: () => {},
  });
  assert.doesNotThrow(() => {
    p.stage("ci-wait");
    p.count("ci-wait", "1/2 checks green");
    /** @type {() => void} */ (/** @type {unknown} */ (renew))();
    p.done();
  });
});
