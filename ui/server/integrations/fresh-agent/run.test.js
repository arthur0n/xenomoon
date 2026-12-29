// #165: the fresh agent runs locked down (each SDK option asserted), counts only a result of
// subtype success, and an abort ends it as not ok. `query` is a fake; no SDK process is started.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testTempDir } from "../../../lib/test-temp-dir.js";

process.env.GAME_DIR = testTempDir("xeno-fresh-agent-");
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
  process.env.ANTHROPIC_API_KEY = "fake-key-for-test";
  const r = await runFreshAgent({ prompt: "P", cwd: "/snap", maxTurns: 7, query: fakeQuery([{ type: "result", subtype: "success", result: "T1 ..." }], rec) }); // prettier-ignore
  delete process.env.ANTHROPIC_API_KEY;
  assert.deepEqual(r, { ok: true, text: "T1 ...", model: "" });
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
  assert.deepEqual(o.settings, { autoMemoryEnabled: false }, "memory off in the flag settings layer (F5)"); // prettier-ignore
  assert.deepEqual(
    o.managedSettings,
    { disableAllHooks: true },
    "only the allowlisted hook switch",
  );
  assert.deepEqual(o.mcpServers, {});
  assert.equal(o.strictMcpConfig, true);
  assert.equal(o.persistSession, false);
  assert.equal(o.maxTurns, 7);
  assert.ok(o.abortController instanceof AbortController);
  assert.deepEqual(Object.keys(o.hooks ?? {}), ["PreToolUse"], "only the read-boundary hook (F2)");
  assert.equal(o.hooks?.PreToolUse?.[0]?.matcher, "Read|Grep|Glob");
  assert.equal(o.plugins, undefined, "no plugins");
  assert.equal(o.env?.ANTHROPIC_API_KEY, undefined, "the owner's plan: no API key (#272)");
  assert.equal(o.env?.PATH, process.env.PATH, "the rest of the environment stays");
});

void test("#313: tools, system prompt and thinking are passed when given, left out when not", async () => {
  const { freshOptions } = await import("./run.js");
  const abortController = new AbortController();
  const o = freshOptions({ cwd: "/x", abortController, tools: [], allow: ["T"], systemPrompt: "S", thinking: { type: "disabled" } }); // prettier-ignore
  assert.deepEqual(o.tools, []);
  assert.deepEqual(o.allowedTools, ["T"]);
  assert.equal(o.systemPrompt, "S");
  assert.deepEqual(o.thinking, { type: "disabled" });
  const plain = freshOptions({ cwd: "/x", abortController });
  assert.deepEqual(plain.tools, ["Read", "Grep", "Glob"]);
  assert.ok(!("systemPrompt" in plain) && !("thinking" in plain));
});

void test("memory off reaches Claude Code (F5): the real SDK query puts autoMemoryEnabled false on its --settings flag", async () => {
  const { PassThrough } = await import("node:stream");
  const { EventEmitter } = await import("node:events");
  const { freshOptions } = await import("./run.js");
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  const abortController = new AbortController();
  /** @type {(args: string[]) => void} */
  let spawned = () => {};
  const args = new Promise((resolve) => (spawned = resolve));
  /** A process that never starts anything: no Claude Code runs. */
  const fakeProcess = () => {
    const p = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), killed: false, exitCode: /** @type {number | null} */ (null) }); // prettier-ignore
    const kill = () => {
      p.killed = true;
      p.exitCode = 1;
      p.stdout.end();
      setImmediate(() => p.emit("exit", 1, null));
      return true;
    };
    p.stdin.on("finish", kill); // the SDK closes stdin first: exit at once, no grace wait
    return Object.assign(p, { kill });
  };
  const options = { ...freshOptions({ cwd: testTempDir("xeno-fresh-argv-"), abortController }), spawnClaudeCodeProcess: (/** @type {{ args: string[] }} */ o) => (spawned(o.args), fakeProcess()) }; // prettier-ignore
  const run = query({ prompt: "P", options: /** @type {Options} */ (/** @type {unknown} */ (options)) }); // prettier-ignore
  const first = run.next().catch(() => null);
  /** @type {NodeJS.Timeout | undefined} */
  let late;
  /** @type {Promise<string[]>} */
  const tooLate = new Promise((_, no) => {
    late = setTimeout(() => {
      no(new Error("no spawn in 2 s"));
    }, 2000);
  });
  const argv = await Promise.race([/** @type {Promise<string[]>} */ (args), tooLate]);
  clearTimeout(late);
  abortController.abort();
  await first;
  const at = argv.indexOf("--settings");
  assert.ok(at >= 0, argv.join(" "));
  /** @type {unknown} */
  const raw = JSON.parse(String(argv[at + 1]));
  assert.equal(/** @type {{ autoMemoryEnabled?: unknown }} */ (raw).autoMemoryEnabled, false);
});

void test("every fresh run reads only its folder (F2): its hook denies a Read outside it and a secret file inside", async () => {
  const dir = testTempDir("xeno-fresh-boundary-");
  const rec = { calls: /** @type {{ prompt: string, options: Options }[]} */ ([]) };
  await runFreshAgent({ prompt: "P", cwd: dir, query: fakeQuery([], rec) });
  const check = rec.calls[0]?.options.hooks?.PreToolUse?.[0]?.hooks[0];
  assert.ok(check);
  /** @param {string} file */
  const decide = async (file) => {
    const input = /** @type {Parameters<typeof check>[0]} */ (/** @type {unknown} */ ({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: file } })); // prettier-ignore
    const out = /** @type {{ hookSpecificOutput?: { permissionDecision?: string } }} */ (await check(input, undefined, { signal: new AbortController().signal })); // prettier-ignore
    return out.hookSpecificOutput?.permissionDecision ?? "allow";
  };
  assert.equal(await decide(`${dir}/a.js`), "allow");
  assert.equal(await decide(`${dir}/../outside.txt`), "deny");
  assert.equal(await decide(`${dir}/.env`), "deny");
});

void test("per run (#272): the model, extra MCP servers with their allowed tools", async () => {
  const rec = { calls: /** @type {{ prompt: string, options: Options }[]} */ ([]) };
  const servers = /** @type {Options["mcpServers"]} */ (/** @type {unknown} */ ({ g: { type: "sdk" } })); // prettier-ignore
  const init = { type: "system", subtype: "init", model: "claude-fable-5-2" };
  const r = await runFreshAgent({ prompt: "P", cwd: "/snap", model: "fable", mcpServers: servers, allow: ["mcp__g__git"], query: fakeQuery([init, { type: "result", subtype: "success", result: "R" }], rec) }); // prettier-ignore
  assert.deepEqual(
    r,
    { ok: true, text: "R", model: "claude-fable-5-2" },
    "the model the run reported",
  );
  const o = rec.calls[0]?.options;
  assert.equal(o?.model, "fable");
  assert.deepEqual(o?.tools, ["Read", "Grep", "Glob"], "no built-in tool added");
  assert.deepEqual(o?.allowedTools, ["Read", "Grep", "Glob", "mcp__g__git"]);
  assert.equal(o?.mcpServers, servers);
  assert.equal(o?.env?.PATH, process.env.PATH, "no env given: today's childEnv");
  const env = { PATH: "/bin" };
  await runFreshAgent({ prompt: "P", cwd: "/snap", env, query: fakeQuery([], rec) });
  assert.equal(rec.calls[1]?.options.env, env, "a caller's env is the whole child environment");
  rec.calls.pop();
  await runFreshAgent({ prompt: "P", cwd: "/snap", model: "opus", query: fakeQuery([], rec) });
  assert.equal(
    rec.calls[1]?.options.model,
    "claude-opus-5-6",
    "a short name goes through sdkModel",
  );
});

void test("a success result with is_error (an API error, e.g. a usage limit) is not ok and keeps its text", async () => {
  const rec = { calls: /** @type {{ prompt: string, options: Options }[]} */ ([]) };
  const r = await runFreshAgent({ prompt: "P", cwd: "/snap", query: fakeQuery([{ type: "result", subtype: "success", is_error: true, result: "You've hit your limit" }], rec) }); // prettier-ignore
  assert.equal(r.ok, false);
  assert.match(/** @type {{ reason: string }} */ (r).reason, /You've hit your limit/);
  assert.equal(/** @type {{ sdkError?: string }} */ (r).sdkError, "You've hit your limit", "the raw SDK text, unwrapped"); // prettier-ignore
  const thrown = await runFreshAgent({ prompt: "P", cwd: "/snap", query: asQuery(() => { throw new Error("You've reached your limit"); }) }); // prettier-ignore
  assert.equal(/** @type {{ sdkError?: string }} */ (thrown).sdkError, "You've reached your limit");
});

void test("a usage limit in any way the SDK reports it sets usageLimit (F7); a quoted one does not", async () => {
  /** @param {unknown[]} msgs */
  const run = (msgs) => runFreshAgent({ prompt: "P", cwd: "/snap", query: fakeQuery(msgs, { calls: [] }) }); // prettier-ignore
  /** @param {Awaited<ReturnType<typeof run>>} r */
  const limit = (r) => (r.ok ? "ok" : r.usageLimit === true);
  const errorResult = await run([{ type: "result", subtype: "error_during_execution", errors: ["other", "Fable 5 requires usage credits"] }]); // prettier-ignore
  assert.equal(limit(errorResult), true, "an error result's errors");
  assert.equal(/** @type {{ sdkError?: string }} */ (errorResult).sdkError, "Fable 5 requires usage credits"); // prettier-ignore
  const marked = { type: "assistant", error: "rate_limit", message: { content: [] } };
  assert.equal(limit(await run([marked, { type: "result", subtype: "error_during_execution", errors: [] }])), true, "an assistant error rate_limit"); // prettier-ignore
  assert.equal(limit(await run([marked])), true, "rate_limit, then no result");
  assert.equal(limit(await run([{ type: "result", subtype: "success", is_error: true, result: "You've hit your limit" }])), true, "an is_error result"); // prettier-ignore
  assert.equal(limit(await runFreshAgent({ prompt: "P", cwd: "/snap", query: asQuery(() => { throw new Error("You're out of extra usage"); }) })), true, "a thrown error"); // prettier-ignore
  assert.equal(limit(await run([{ type: "result", subtype: "success", is_error: true, result: "tool said You've hit your limit" }])), false, "quoted only"); // prettier-ignore
  assert.equal(limit(await run([{ type: "assistant", error: "overloaded" }, { type: "result", subtype: "error_during_execution", errors: ["boom"] }])), false, "another error"); // prettier-ignore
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
