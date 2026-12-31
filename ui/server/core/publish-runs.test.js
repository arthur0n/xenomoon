// The running publishes (#345): one per issue, its part, its end once, a stop of one, of a chat's and
// of all with the close's short wait, the external-run count and the running lines. In memory only.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  startPublish,
  publishOf,
  sessionPublishing,
  stopPublish,
  stopPublishesOf,
  stopAllPublishes,
  publishChips,
  onPublishChange,
  PUBLISH_TASK,
} from "./publish-runs.js";
import { externalRunCount } from "./external-runs.js";
import { graceOf, hurryStops, killOnStop, readProcs, CLOSE_GRACE_MS } from "./kill-tree.js";
import { spawn } from "node:child_process";

const MARKER = "xm-pr-marker";
/** A child with a grandchild that ignores SIGTERM (B2); its pids. Killed in the test's finally.
 * @returns {Promise<{ child: import("node:child_process").ChildProcess, kid: number }>} */
function termIgnoringTree() {
  const kid = "process.on('SIGTERM',()=>{});setInterval(()=>{},1e3)";
  const code = `const k=require('child_process').spawn(process.execPath,['-e',${JSON.stringify(kid)},'${MARKER}'],{stdio:'ignore'});setTimeout(()=>console.log(k.pid),100);setInterval(()=>{},1e3);`; // prettier-ignore
  const child = spawn(process.execPath, ["-e", code, MARKER], { stdio: ["ignore", "pipe", "ignore"] }); // prettier-ignore
  return new Promise((resolve) => {
    child.stdout?.once("data", (d) => {
      resolve({ child, kid: Number(String(d).trim()) });
    });
  });
}
/** @param {number} pid */
const alive = (pid) => readProcs().some((p) => p.pid === pid);
/** @param {number} pid */
const end = (pid) => {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // gone
  }
};

/** @param {ReturnType<typeof startPublish>} h */
const handle = (h) => {
  if ("running" in h) throw new Error("expected a start");
  return h;
};

test("a start is listed with its part until its end; a second start for the issue is refused", () => {
  const base = externalRunCount();
  let changes = 0;
  const off = onPublishChange(() => changes++);
  const h = handle(startPublish("12", "s1", 1000));
  assert.equal(externalRunCount(), base + 1);
  assert.deepEqual(startPublish("12", "s2"), {
    running: { issue: "12", session: "s1", since: 1000, part: "" },
  });
  h.progress(3, 7);
  assert.equal(publishOf("12")?.part, "part 3 of 7");
  assert.deepEqual(publishChips(), [
    {
      taskId: `${PUBLISH_TASK}12`,
      toolUseId: `${PUBLISH_TASK}12`,
      label: "publish",
      desc: "#12: part 3 of 7",
      started: 1000,
      background: true,
    },
  ]);
  assert.equal(sessionPublishing("s1"), true);
  assert.equal(sessionPublishing("s2"), false);
  h.end();
  h.end();
  h.progress(4, 7);
  assert.equal(publishOf("12"), undefined);
  assert.equal(externalRunCount(), base);
  assert.equal(changes, 3); // start, part, end
  off();
});

test("a stop aborts that issue's signal only; a stop of an issue not running says false", () => {
  const a = handle(startPublish("1", "s1"));
  const b = handle(startPublish("2", "s1"));
  assert.equal(stopPublish("1"), true);
  assert.equal(a.signal.aborted, true);
  assert.equal(b.signal.aborted, false);
  assert.equal(stopPublish("9"), false);
  a.end();
  b.end();
});

test("the end of a chat stops the publishes it started, not another chat's", () => {
  const a = handle(startPublish("1", "s1"));
  const b = handle(startPublish("2", "s2"));
  assert.equal(stopPublishesOf("s1"), 1);
  assert.equal(stopPublishesOf(null), 0);
  assert.equal(a.signal.aborted, true);
  assert.equal(b.signal.aborted, false);
  a.end();
  b.end();
});

test(
  "the server close stops every publish with the close's short wait and waits for their ends",
  { timeout: 2000 },
  async () => {
    const a = handle(startPublish("1", "s1"));
    const b = handle(startPublish("2", "s2"));
    for (const h of [a, b]) h.signal.addEventListener("abort", () => setTimeout(h.end, 5));
    await stopAllPublishes();
    hurryStops(false);
    assert.equal(graceOf(a.signal), CLOSE_GRACE_MS);
    assert.equal(b.signal.aborted, true);
    assert.deepEqual(publishChips(), []);
  },
);

test(
  "a close while a stop already waits its 5 s: the close shortens it, SIGKILL comes within its short wait (B2)",
  { timeout: 4000 },
  async () => {
    const { child, kid } = await termIgnoringTree();
    const h = handle(startPublish("3", "s3"));
    const hook = killOnStop(child, h.signal);
    h.signal.addEventListener("abort", () => void hook.gone().then(h.end));
    try {
      assert.equal(stopPublish("3"), true); // the owner's stop: 5 s before SIGKILL
      await new Promise((r) => setTimeout(r, 100));
      const t0 = Date.now();
      await stopAllPublishes();
      assert.ok(Date.now() - t0 < 1500, `the close waited ${Date.now() - t0} ms`);
      assert.equal(alive(kid), false, `pid ${kid} still runs`);
    } finally {
      hurryStops(false);
      for (const pid of [child.pid ?? 0, kid]) end(pid);
    }
  },
);
