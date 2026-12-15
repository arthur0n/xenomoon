// The Hermes check with an injected gateway (fetch) and login probe: no real network, no
// real `hermes` process. A local Nous gateway is green only when logged in.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkHermes, loginProblem } from "./hermes-check.js";
import { hermesLoginCommand } from "./hermes-profile.js";

const PROFILE = "webapp-alpha";
const CMD = hermesLoginCommand(PROFILE);
const LOCAL = "http://localhost:8643";
const REMOTE = "http://gateway.example:8643";

/** A gateway that answers every path with 200; toolsets list no web tool, so no local
 * web-backend probe runs. @type {typeof fetch} */
const gateway = /** @type {typeof fetch} */ (
  async (/** @type {string | URL | Request} */ url) => {
    const u = url instanceof Request ? url.url : url.toString();
    const body = u.endsWith("/v1/models")
      ? { data: [{ id: "hermes-4" }] }
      : u.endsWith("/v1/toolsets")
        ? { data: [] }
        : { features: { run_status: true, run_events_sse: true } };
    return new Response(JSON.stringify(body), { status: 200 });
  }
);

/** A login probe that answers `state` and records each profile it was asked for.
 * @param {import("./hermes-login.js").LoginStateName} state @param {string} [message]
 * @param {string[]} [calls] */
const login = (state, message = "", calls = []) => ({
  fetch: gateway,
  loginState: async (/** @type {string} */ profile) => {
    calls.push(profile);
    return { state, message, command: CMD };
  },
});

const cfg = (apiUrl = LOCAL) => ({ apiUrl, apiKey: "k", profile: PROFILE });

test("checkHermes: a local gateway logged in is ok with authMode 'logged in'", async () => {
  const calls = /** @type {string[]} */ ([]);
  const r = await checkHermes(cfg(), 1000, login("logged in", "nous: logged in", calls));
  assert.equal(r.ok, true);
  assert.equal(r.authMode, "logged in");
  assert.deepEqual(r.models, ["hermes-4"]);
  assert.deepEqual(calls, [PROFILE]);
});

test("checkHermes: logged out is not ok and the error gives the state and the command", async () => {
  const r = await checkHermes(cfg(), 1000, login("logged out", "no Nous login is stored"));
  assert.equal(r.ok, false);
  assert.equal(r.reachable, true);
  assert.equal(r.loginState, "logged out");
  assert.match(r.error ?? "", /logged out/);
  assert.match(r.error ?? "", /no Nous login is stored/);
  assert.ok((r.error ?? "").includes(CMD));
});

test("checkHermes: unknown is never green and keeps Hermes's real message and the command", async () => {
  const r = await checkHermes(cfg(), 1000, login("unknown", "Portal answered 503 Bad Gateway"));
  assert.equal(r.ok, false);
  assert.equal(r.loginState, "unknown");
  assert.match(r.error ?? "", /login unknown/);
  assert.match(r.error ?? "", /Portal answered 503 Bad Gateway/);
  assert.ok((r.error ?? "").includes(CMD));
});

test("checkHermes: a profile on another provider stays green on /v1/models", async () => {
  const r = await checkHermes(cfg(), 1000, login("not nous", "Hermes uses another provider"));
  assert.equal(r.ok, true);
  assert.equal(r.authMode, undefined);
  assert.equal(r.error, undefined);
});

test("checkHermes: a gateway on another machine is green on /v1/models, no login probe", async () => {
  const calls = /** @type {string[]} */ ([]);
  const r = await checkHermes(cfg(REMOTE), 1000, login("logged out", "", calls));
  assert.equal(r.ok, true);
  assert.deepEqual(calls, []);
});

test("checkHermes: a gateway that does not answer is not probed for the login", async () => {
  const calls = /** @type {string[]} */ ([]);
  const deps = {
    ...login("logged in", "", calls),
    fetch: /** @type {typeof fetch} */ (
      async () => {
        throw new Error("ECONNREFUSED");
      }
    ),
  };
  const r = await checkHermes(cfg(), 1000, deps);
  assert.equal(r.ok, false);
  assert.equal(r.reachable, false);
  assert.deepEqual(calls, []);
});

test("loginProblem: nothing for logged in or another provider", () => {
  assert.equal(loginProblem({ state: "logged in", message: "", command: CMD }), null);
  assert.equal(loginProblem({ state: "not nous", message: "", command: CMD }), null);
});
