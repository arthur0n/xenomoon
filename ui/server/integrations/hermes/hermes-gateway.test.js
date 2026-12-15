// The hub's start of Hermes prints the login state the Hermes check gives: injected config,
// check and login probe; no real gateway, no real `hermes` process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { maybeStartHermesGateway, warnLoginState } from "./hermes-gateway.js";
import { hermesLoginCommand } from "./hermes-profile.js";

const PROFILE = "webapp-alpha";
const CMD = hermesLoginCommand(PROFILE);
const CFG = {
  enabled: true,
  apiUrl: "http://localhost:8643",
  apiKey: "k",
  model: "hermes-4",
  roles: [],
  profile: PROFILE,
};

test("maybeStartHermesGateway: a running gateway that is logged out prints the state and the command", async () => {
  const lines = /** @type {string[]} */ ([]);
  const child = await maybeStartHermesGateway({
    cfg: CFG,
    check: async () => ({
      ok: false,
      reachable: true,
      authOk: true,
      loginState: "logged out",
      error: `Hermes logged out — no Nous login is stored. Log in in a terminal: ${CMD}`,
    }),
    warn: (l) => lines.push(l),
  });
  assert.equal(child, null);
  const said = lines.find((l) => l.includes("logged out"));
  assert.ok(said?.includes(CMD), lines.join("\n"));
});

test("maybeStartHermesGateway: a running gateway that is logged in prints no login line", async () => {
  const lines = /** @type {string[]} */ ([]);
  await maybeStartHermesGateway({
    cfg: CFG,
    check: async () => ({ ok: true, reachable: true, authOk: true, authMode: "logged in" }),
    warn: (l) => lines.push(l),
  });
  assert.equal(
    lines.find((l) => l.includes("✗")),
    undefined,
  );
});

test("warnLoginState: logged out prints the state, Hermes's message and the command", async () => {
  const lines = /** @type {string[]} */ ([]);
  await warnLoginState(PROFILE, {
    loginState: async () => ({
      state: "logged out",
      message: "Invalid refresh token",
      command: CMD,
    }),
    warn: (l) => lines.push(l),
  });
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? "", /logged out — Invalid refresh token/);
  assert.ok((lines[0] ?? "").includes(CMD));
});

test("warnLoginState: logged in prints nothing", async () => {
  const lines = /** @type {string[]} */ ([]);
  await warnLoginState(PROFILE, {
    loginState: async () => ({ state: "logged in", message: "nous: logged in", command: CMD }),
    warn: (l) => lines.push(l),
  });
  assert.deepEqual(lines, []);
});
