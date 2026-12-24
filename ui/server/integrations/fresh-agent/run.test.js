// #165: the fresh agent runs locked down (each SDK option asserted), counts only a result of
// subtype success, and an abort ends it as not ok. `query` is a fake; no SDK process is started.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-fresh-agent-"));
const { runFreshAgent, FRESH_TOOLS } = await import("./run.js");
const { MODEL } = await import("../../core/config.js");

/** @typedef {import("@anthropic-ai/claude-agent-sdk").Options} Options */
/** @typedef {NonNullable<Parameters<typeof runFreshAgent>[0]["query"]>} Query */
/** @param {(p: { prompt: string, options: Options }) => AsyncIterable<unknown>} fn @returns {Query} */
const asQuery = (fn) => /** @type {Query} */ (/** @type {unknown} */ (fn));

/** A fake query that records its call and yields `msgs`.
 * @param {unknown[]} msgs @param {{ calls: { prompt: string, options: Options }[] }} rec */
const fakeQuery = (msgs, rec) =>
  asQuery((params) => {
    rec.calls.push(params);
    return (async function* () {
      for (const m of msgs) yield m;
    })();
  });

void test("the options passed to query are the locked-down set", async () => {
  const rec = { calls: /** @type {{ prompt: string, options: Options }[]} */ ([]) };
  const r = await runFreshAgent({ prompt: "P", cwd: "/snap", maxTurns: 7, query: fakeQuery([{ type: "result", subtype: "success", result: "T1 ..." }], rec) }); // prettier-ignore
  assert.deepEqual(r, { ok: true, text: "T1 ..." });
  const call = rec.calls[0];
  assert.ok(call);
  const { prompt, options: o } = call;
  assert.equal(prompt, "P");
  assert.equal(o.cwd, "/snap");
  assert.equal(MODEL, "opus");
  assert.equal(o.model, "claude-opus-5-6");
  assert.deepEqual(o.tools, ["Read", "Grep", "Glob"]);
  assert.deepEqual(o.allowedTools, ["Read", "Grep", "Glob"]);
  assert.deepEqual(FRESH_TOOLS, ["Read", "Grep", "Glob"]);
  assert.deepEqual(o.settingSources, []);
  assert.deepEqual(o.managedSettings, { disableAllHooks: true });
  assert.deepEqual(o.mcpServers, {});
  assert.equal(o.strictMcpConfig, true);
  assert.equal(o.persistSession, false);
  assert.equal(o.maxTurns, 7);
  assert.ok(o.abortController instanceof AbortController);
  assert.equal(o.hooks, undefined, "no hook callbacks");
  assert.equal(o.plugins, undefined, "no plugins");
});

void test("a result that is not subtype success is not ok", async () => {
  const rec = { calls: /** @type {{ prompt: string, options: Options }[]} */ ([]) };
  const r = await runFreshAgent({ prompt: "P", cwd: "/snap", query: fakeQuery([{ type: "result", subtype: "error_max_turns" }], rec) }); // prettier-ignore
  assert.equal(r.ok, false);
  assert.match(/** @type {{ reason: string }} */ (r).reason, /error_max_turns/);
});

void test("an abort of the signal aborts the run and ends it not ok", async () => {
  const ac = new AbortController();
  /** @type {AbortController | undefined} */
  let inner;
  const query = asQuery(({ options }) => {
    inner = options.abortController;
    return (async function* () {
      yield { type: "assistant" };
      ac.abort();
      yield { type: "result", subtype: "success", result: "late" };
    })();
  });
  const r = await runFreshAgent({ prompt: "P", cwd: "/snap", signal: ac.signal, query });
  assert.deepEqual(r, { ok: false, reason: "the run was aborted" });
  assert.equal(inner?.signal.aborted, true, "the SDK's abortController was aborted");
});

void test("a signal already aborted runs nothing", async () => {
  const ac = new AbortController();
  ac.abort();
  const rec = { calls: /** @type {{ prompt: string, options: Options }[]} */ ([]) };
  const r = await runFreshAgent({ prompt: "P", cwd: "/snap", signal: ac.signal, query: fakeQuery([], rec) }); // prettier-ignore
  assert.equal(r.ok, false);
  assert.equal(rec.calls.length, 0);
});

void test("the deadline (an injected timer) aborts the run and ends it timed out", async () => {
  /** @type {{ fn: () => void, ms: number } | undefined} */
  let armed;
  let cancelled = false;
  /** @type {AbortController | undefined} */
  let inner;
  const query = asQuery(({ options }) => {
    inner = options.abortController;
    return (async function* () {
      yield { type: "assistant" };
      armed?.fn();
      if (!options.abortController?.signal.aborted) yield { type: "result", subtype: "success", result: "late" }; // prettier-ignore
      throw new Error("aborted by the SDK");
    })();
  });
  const setTimer = (/** @type {() => void} */ fn, /** @type {number} */ ms) => ((armed = { fn, ms }), () => { cancelled = true; }); // prettier-ignore
  const r = await runFreshAgent({ prompt: "P", cwd: "/snap", deadlineMs: 20 * 60_000, query, setTimer }); // prettier-ignore
  assert.deepEqual(r, { ok: false, reason: "timed out after 20 min" });
  assert.equal(armed?.ms, 20 * 60_000);
  assert.equal(inner?.signal.aborted, true, "the SDK's abortController was aborted");
  assert.equal(cancelled, true, "the timer is cleared when the run ends");
});
