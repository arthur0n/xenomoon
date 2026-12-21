// The hub's start of Hermes prints the login state the Hermes check gives: injected config,
// check and login probe; no real gateway, no real `hermes` process.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runShutdown } from "../../core/shutdown.js";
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

test("maybeStartHermesGateway: the gateway starts detached and unref'd, with no shutdown step", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-gw-"));
  try {
    /** @type {Array<{ cmd: string, args: string[], opts: Record<string, unknown> }>} */
    const calls = [];
    let unrefs = 0;
    const exitListeners = process.listenerCount("exit");
    const child = await maybeStartHermesGateway({
      cfg: CFG,
      check: async () => ({ ok: false, reachable: false, authOk: false, error: "down" }),
      warnLogin: async () => {},
      warn: () => {},
      logFile: path.join(dir, "gw.log"),
      spawn: /** @type {any} */ (
        (
          /** @type {string} */ cmd,
          /** @type {string[]} */ args,
          /** @type {Record<string, unknown>} */ opts,
        ) => {
          calls.push({ cmd, args, opts });
          return Object.assign(new EventEmitter(), {
            unref: () => {
              unrefs++;
            },
          });
        }
      ),
    });
    assert.ok(child);
    assert.equal(calls.length, 1);
    assert.deepEqual([calls[0]?.cmd, calls[0]?.args], ["hermes", ["gateway"]]);
    assert.equal(calls[0]?.opts.detached, true);
    assert.equal(unrefs, 1);
    // No project stop kills it: no exit listener, no step on the shutdown path.
    assert.equal(process.listenerCount("exit"), exitListeners);
    const steps = await runShutdown();
    assert.equal(
      steps.find((s) => s.name === "hermes-gateway"),
      undefined,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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
