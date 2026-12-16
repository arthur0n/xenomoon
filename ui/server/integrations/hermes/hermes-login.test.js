// The Nous login state of a Hermes profile, with an injected runner and clock: no real
// `hermes` process, no real wait.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hermesLoginState,
  hermesUsesNous,
  isLostLogin,
  isLocalGateway,
  LOGIN_PROBE_KILL_MS,
  safeMessage,
} from "./hermes-login.js";
import { hermesLoginCommand } from "./hermes-profile.js";

const PROFILE = "webapp-alpha";
const CMD = hermesLoginCommand(PROFILE);
const NOUS_CONFIG = () => "model:\n  provider: nous\n";

/** Deps whose probe prints `stdout`, and a clock that never fires.
 * @param {string} stdout @param {unknown[][]} [calls] */
const answering = (stdout, calls = []) => ({
  env: {},
  readConfig: NOUS_CONFIG,
  /** @param {string} cmd @param {string[]} args @param {{ env: NodeJS.ProcessEnv, timeoutMs: number }} opts */
  run: (cmd, args, opts) => {
    calls.push([cmd, args, opts.env.HERMES_HOME, opts.timeoutMs]);
    return Promise.resolve({ stdout, stderr: "", code: 0 });
  },
  wait: () => new Promise(() => {}),
});

void test("`nous: logged in` is logged in, probed with the profile's HERMES_HOME", async () => {
  /** @type {unknown[][]} */
  const calls = [];
  const s = await hermesLoginState(
    PROFILE,
    answering("nous: logged in\nauth_type: oauth\n", calls),
  );
  assert.deepEqual(s, { state: "logged in", message: "nous: logged in", command: CMD });
  assert.equal(calls[0]?.[0], "hermes");
  assert.deepEqual(calls[0]?.[1], ["auth", "status", "nous"]);
  assert.match(String(calls[0]?.[2]), /profiles\/webapp-alpha$/);
});

void test("`nous: logged out` with no reason is logged out (no login stored), with the command", async () => {
  const s = await hermesLoginState(PROFILE, answering("nous: logged out\n"));
  assert.deepEqual(s, { state: "logged out", message: "no Nous login is stored", command: CMD });
});

void test("a lost-login reason is logged out and keeps Hermes's text", async () => {
  const s = await hermesLoginState(
    PROFILE,
    answering("nous: logged out (Hermes is not logged into Nous Portal.)\n"),
  );
  assert.equal(s.state, "logged out");
  assert.equal(s.message, "Hermes is not logged into Nous Portal.");
  assert.equal(s.command, CMD);
});

void test("any other reason is unknown and keeps Hermes's real message", async () => {
  const s = await hermesLoginState(
    PROFILE,
    answering("nous: logged out (Portal HTTP 503 (busy))\n"),
  );
  assert.deepEqual(s, { state: "unknown", message: "Portal HTTP 503 (busy)", command: CMD });
});

void test("output that is not a status line is unknown with what Hermes said", async () => {
  const s = await hermesLoginState(PROFILE, answering("Traceback: boom"));
  assert.deepEqual(s, { state: "unknown", message: "Traceback: boom", command: CMD });
});

void test("no answer by the deadline is unknown, and the probe is not killed before 120 s", async () => {
  /** @type {number[]} */
  const waited = [];
  /** @type {number[]} */
  const killAt = [];
  const s = await hermesLoginState(PROFILE, {
    env: {},
    readConfig: NOUS_CONFIG,
    run: (_c, _a, opts) => {
      killAt.push(opts.timeoutMs);
      return new Promise(() => {}); // the probe is still running
    },
    wait: (ms) => {
      waited.push(ms);
      return Promise.resolve();
    },
  });
  assert.equal(s.state, "unknown");
  assert.equal(s.command, CMD);
  assert.deepEqual(waited, [20_000]);
  assert.deepEqual(killAt, [LOGIN_PROBE_KILL_MS]);
  assert.ok(LOGIN_PROBE_KILL_MS >= 120_000);
});

void test("another provider in config or HERMES_INFERENCE_PROVIDER skips the probe: not nous", async () => {
  let ran = false;
  const s = await hermesLoginState(PROFILE, {
    env: {},
    readConfig: () => "model:\n  provider: openrouter\n",
    run: () => {
      ran = true;
      return Promise.resolve({ stdout: "", stderr: "", code: 0 });
    },
  });
  assert.equal(s.state, "not nous");
  assert.equal(s.command, CMD);
  assert.equal(ran, false);
  assert.equal(
    hermesUsesNous(PROFILE, { HERMES_INFERENCE_PROVIDER: "anthropic" }, () => null),
    false,
  );
});

void test("the probe runs for nous, auto, an unset provider, and config nous over a stale env", () => {
  assert.equal(
    hermesUsesNous(PROFILE, {}, () => null),
    true,
  );
  assert.equal(
    hermesUsesNous(PROFILE, {}, () => "model:\n  provider: auto\n"),
    true,
  );
  assert.equal(
    hermesUsesNous(PROFILE, {}, () => 'model:\n  provider: "nous"\n'),
    true,
  );
  assert.equal(
    hermesUsesNous(PROFILE, { HERMES_INFERENCE_PROVIDER: "openrouter" }, NOUS_CONFIG),
    true,
  );
});

void test("a trailing YAML comment or quotes do not hide the provider", () => {
  assert.equal(
    hermesUsesNous(PROFILE, {}, () => "model:\n  provider: nous # primary provider\n"),
    true,
  );
  assert.equal(
    hermesUsesNous(PROFILE, {}, () => "model:\n  provider: 'nous' # quoted\n"),
    true,
  );
  assert.equal(
    hermesUsesNous(PROFILE, {}, () => "model:\n  provider: openrouter # comment\n"),
    false,
  );
});

// A made-up 44-character run, not a secret. It is built from parts and has a plain name, so the
// secret scan (gitleaks, any version) sees no key-shaped literal here.
const LONG_RUN = ["abcdefghijklm", "nopqrstuvwxyz", "0123456789", "ABCDEFGH"].join("");

void test("an Authorization header in Hermes's output never reaches the message", async () => {
  const s = await hermesLoginState(
    PROFILE,
    answering(`DEBUG POST /token Authorization: Bearer ${LONG_RUN}`),
  );
  assert.equal(s.state, "unknown");
  assert.ok(!s.message.includes(LONG_RUN), s.message);
  assert.ok(!s.message.includes("abcdefgh"), s.message);
  assert.match(s.message, /\[redacted\]/);
});

void test("a token value or a long secret-like run is redacted, the message cut to 300", () => {
  assert.equal(safeMessage("refresh access_token=xyz123"), "refresh access_token=[redacted]");
  assert.ok(!safeMessage('failed ({"refresh_token":"abc123"})').includes("abc123"));
  assert.equal(safeMessage(`Bearer ${LONG_RUN}`), "Bearer [redacted]");
  assert.equal(safeMessage(`saw ${LONG_RUN} here`), "saw [redacted] here");
  assert.equal(safeMessage("x ".repeat(400)).length, 300);
});

void test("a multi-line stderr keeps its first non-empty line only", async () => {
  const s = await hermesLoginState(PROFILE, {
    ...answering(""),
    run: () =>
      Promise.resolve({ stdout: "", stderr: "\nTraceback: boom\n  line 2\nsecret", code: 1 }),
  });
  assert.equal(s.message, "Traceback: boom");
});

void test("a rejected runner's error is made safe too", async () => {
  const s = await hermesLoginState(PROFILE, {
    ...answering(""),
    run: () => Promise.reject(new Error(`spawn failed\nAuthorization: Bearer ${LONG_RUN}`)),
  });
  assert.deepEqual(s, { state: "unknown", message: "spawn failed", command: CMD });
});

void test("ordinary reasons come through unchanged", () => {
  for (const text of [
    "No access token found for Nous Portal login.",
    "Invalid refresh token",
    "Hermes is not logged into Nous Portal.",
  ]) {
    assert.equal(safeMessage(text), text);
  }
});

void test("a lost-login text after the first line still gives logged out", async () => {
  const s = await hermesLoginState(
    PROFILE,
    answering("nous: logged out (Portal refresh failed\nInvalid refresh token)\n"),
  );
  assert.deepEqual(s, { state: "logged out", message: "Portal refresh failed", command: CMD });
});

for (const text of [
  "No access token found for Nous Portal login.",
  "Hermes is not logged into Nous Portal.",
  "Invalid refresh token",
  "Session expired and no refresh token is available.",
  "Nous Portal detected refresh-token reuse and revoked this session.",
]) {
  void test(`isLostLogin: ${text}`, () => {
    assert.equal(isLostLogin(text), true);
  });
}

void test("isLostLogin: other errors are not a lost login", () => {
  assert.equal(isLostLogin("Portal HTTP 503"), false);
});

void test("isLocalGateway: this machine only", () => {
  assert.equal(isLocalGateway("http://localhost:8643"), true);
  assert.equal(isLocalGateway("http://127.0.0.1:8643"), true);
  assert.equal(isLocalGateway("http://[::1]:8643"), true);
  assert.equal(isLocalGateway("https://hermes.example.com"), false);
  assert.equal(isLocalGateway("not a url"), false);
  assert.equal(isLocalGateway(null), false);
});
