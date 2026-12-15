// node:test coverage for #174 slice 3: a Hermes run or feedback lost to the login stops as a
// broken tool (no retry, no researcher, the login command). Network is a fetch stub and the
// login probe is injected, so no gateway and no `hermes` process is ever started.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-hermes-login-"));
process.env.HERMES_ENABLED = "false";
process.env.HERMES_XM_PROFILE = "login-test";
const { makeHermesTool, makeHermesFeedbackTool } = await import("./hermes-tool.js");
const { NARROWER_THEN_RESEARCHER } = await import("./hermes-delivery.js");
const { hermesLoginCommand } = await import("../integrations/hermes/hermes-profile.js");

/** @typedef {import("../../lib/types.js").OutMsg} OutMsg */
/** @typedef {import("@anthropic-ai/claude-agent-sdk").SDKUserMessage} SDKUserMessage */

const realFetch = globalThis.fetch;
const COMMAND = hermesLoginCommand("login-test");
const REMOTE = "http://hermes.test/api";
// [::1] is local for isLocalGateway but not for the dispatch guard's web-backend check
// (hermes-tool.js), so the run is created without reading a real Hermes profile.
const LOCAL = "http://[::1]:8642";
const FAST_POLL_MS = 5;
/** The five lost-login texts (hermes-login.js LOST_LOGIN_TEXTS), as Hermes writes them. */
const LOST_TEXTS = [
  "No access token found for Nous Portal",
  "Not logged into Nous Portal",
  "Invalid refresh token",
  "No refresh token is available; log in again",
  "The Portal revoked this session",
];

/** @param {{ ok?: boolean, status?: number, payload?: unknown }} [spec] */
function fakeRes(spec = {}) {
  const { ok = true, status = 200, payload = {} } = spec;
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  return { ok, status, statusText: "TEST", body: null, text: () => Promise.resolve(text) };
}

/** @param {(url: string) => unknown} route */
function installFetch(route) {
  const stub = (/** @type {string} */ url) => Promise.resolve(route(url));
  globalThis.fetch = /** @type {typeof fetch} */ (/** @type {unknown} */ (stub));
}

/** @param {string} url */
function enableHermes(url) {
  process.env.HERMES_ENABLED = "true";
  process.env.HERMES_API_URL = url;
  process.env.HERMES_API_KEY = "k-test";
}

/** A login probe that records its calls and answers `state`. @param {string} state */
function probeSaying(state) {
  /** @type {string[]} */
  const calls = [];
  /** @param {string} profile */
  const probe = (profile) => {
    calls.push(profile);
    return Promise.resolve({ state, command: COMMAND });
  };
  return { probe, calls };
}

/** @param {unknown} r @returns {string} */
const textOf = (r) => /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";

beforeEach(() => {
  globalThis.fetch = realFetch;
  process.env.HERMES_ENABLED = "false";
});

/** Fire a run whose first status read is `failed` with `error`; resolve with the pushed turn's text.
 * @param {string} runId @param {string} url @param {string} error @param {ReturnType<typeof probeSaying>["probe"]} probe */
async function failedRunTurn(runId, url, error, probe) {
  enableHermes(url);
  installFetch((u) => {
    if (u.endsWith("/v1/runs")) return fakeRes({ payload: { run_id: runId } });
    if (u.includes("/events")) return fakeRes({ ok: false });
    return fakeRes({ payload: { status: "failed", error } });
  });
  /** @type {SDKUserMessage[]} */
  const pushed = [];
  /** @type {Promise<SDKUserMessage>} */
  const turn = new Promise((resolve) => {
    const t = makeHermesTool(
      () => {},
      (m) => {
        pushed.push(m);
        resolve(m);
      },
      { pollMs: FAST_POLL_MS, loginProbe: probe },
    );
    void t.handler({ task: "q", persona: undefined }, {});
  });
  const m = /** @type {{ message: { content: { text?: string }[] } }} */ (
    /** @type {unknown} */ (await turn)
  );
  return { text: m.message.content[0]?.text ?? "", pushed };
}

/** A broken-tool turn: the login is gone, the command, no retry, no researcher. @param {string} text */
function assertLostLogin(text) {
  assert.ok(text.includes(COMMAND), text);
  assert.match(text, /login is gone/);
  assert.match(text, /BROKEN TOOL: do NOT call mcp__ui__hermes again and do NOT dispatch/);
  assert.ok(!text.includes(NARROWER_THEN_RESEARCHER), text);
}

for (const [i, lost] of LOST_TEXTS.entries()) {
  test(`hermes login: a run failed with "${lost}" is a broken tool with the login command`, async () => {
    const { probe, calls } = probeSaying("logged in");
    const { text } = await failedRunTurn(`r-lost-${i}`, REMOTE, lost, probe);
    assertLostLogin(text);
    assert.equal(calls.length, 0); // the text is enough: no probe
  });
}

test("hermes login: a lost-login text behind a long prefix is still found (run and create)", async () => {
  const long = `${"x".repeat(600)} Invalid refresh token`;
  const { probe } = probeSaying("logged in");
  assertLostLogin((await failedRunTurn("r-lost-long", REMOTE, long, probe)).text);
  enableHermes(REMOTE);
  installFetch(() => fakeRes({ ok: false, status: 401, payload: long }));
  const t = makeHermesTool(
    () => {},
    () => {},
    { loginProbe: probe },
  );
  assertLostLogin(textOf(await t.handler({ task: "q", persona: undefined }, {})));
});

test("hermes login: a remote gateway is never probed and keeps its own error", async () => {
  const { probe, calls } = probeSaying("logged out");
  const { text } = await failedRunTurn("r-remote", REMOTE, "model overloaded", probe);
  assert.equal(calls.length, 0);
  assert.match(text, /model overloaded/);
  assert.ok(text.includes(NARROWER_THEN_RESEARCHER), text);
  assert.ok(!text.includes(COMMAND));
});

test("hermes login: a local gateway with another error and the probe saying logged out is a broken tool", async () => {
  const { probe, calls } = probeSaying("logged out");
  const { text } = await failedRunTurn("r-local-out", LOCAL, "model overloaded", probe);
  assert.deepEqual(calls, ["login-test"]);
  assertLostLogin(text);
});

test("hermes login: the probe saying logged in keeps today's narrower-then-researcher rule", async () => {
  const { probe, calls } = probeSaying("logged in");
  const { text, pushed } = await failedRunTurn("r-local-in", LOCAL, "model overloaded", probe);
  assert.equal(calls.length, 1);
  assert.equal(pushed.length, 1);
  assert.ok(text.includes(NARROWER_THEN_RESEARCHER), text);
  assert.ok(!text.includes(COMMAND));
});

test("hermes login: a run create failure on a lost login names the command, no researcher", async () => {
  enableHermes(LOCAL);
  installFetch(() => fakeRes({ ok: false, status: 500, payload: "boom" }));
  const { probe, calls } = probeSaying("logged out");
  const t = makeHermesTool(
    () => {},
    () => {},
    { loginProbe: probe },
  );
  const out = textOf(await t.handler({ task: "q", persona: undefined }, {}));
  assert.equal(calls.length, 1);
  assertLostLogin(out);
});

test("hermes_feedback login: a feedback run ended on a lost login names the command", async () => {
  enableHermes(REMOTE);
  installFetch((u) => {
    if (u.endsWith("/v1/runs")) return fakeRes({ payload: { run_id: "f-lost" } });
    return fakeRes({ payload: { status: "failed", error: "Not logged into Nous Portal" } });
  });
  /** @type {OutMsg[]} */
  const sent = [];
  /** @type {(text: string) => void} */
  let done = () => {};
  /** @type {Promise<string>} */
  const ended = new Promise((resolve) => {
    done = resolve;
  });
  const send = (/** @type {OutMsg} */ m) => {
    sent.push(m);
    if (m.type === "hermes" && m.phase === "done") done(String(m.text));
  };
  const { probe } = probeSaying("logged in");
  const t = makeHermesFeedbackTool(send, { pollMs: FAST_POLL_MS, loginProbe: probe });
  await t.handler({ runId: "r1", verdict: "useful", notes: "n" }, {});
  const pill = await ended;
  assert.ok(pill.includes(COMMAND), pill);
  assert.match(pill, /login is gone/);
  assert.doesNotMatch(pill, /recorded feedback/);
});

test("hermes_feedback login: a feedback create failure on a lost login names the command", async () => {
  enableHermes(REMOTE);
  installFetch(() => fakeRes({ ok: false, status: 401, payload: "No access token found" }));
  const t = makeHermesFeedbackTool(() => {}, { loginProbe: probeSaying("logged in").probe });
  const out = textOf(await t.handler({ runId: "r1", verdict: "useful", notes: "n" }, {}));
  assert.match(out, /Feedback not recorded/);
  assertLostLogin(out);
});
