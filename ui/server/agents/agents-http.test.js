// Sign in answers the login state and the login command; it runs and opens nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runAuthFlow } from "./agents-http.js";
import { getAgent } from "./registry.js";

const CMD = 'HERMES_HOME="/h" hermes portal login';

/** @param {"logged in" | "logged out" | "unknown" | "not nous"} state */
const flow = (state) =>
  runAuthFlow({ state: () => Promise.resolve({ state, message: "m", command: CMD }) });

void test("Sign in answers each state with the command; authed only when logged in", async () => {
  assert.deepEqual(await flow("logged in"), {
    ok: true,
    state: "logged in",
    authed: true,
    message: "m",
    command: CMD,
    opened: false,
  });
  for (const s of /** @type {const} */ (["logged out", "unknown", "not nous"])) {
    const r = await flow(s);
    assert.equal(r.state, s);
    assert.equal(r.authed, false);
    assert.equal(r.command, CMD);
    assert.equal(r.opened, false);
  }
});

void test("the Hermes sign-in only reads the login state: no command to spawn or open", () => {
  const auth = getAgent("hermes")?.auth;
  assert.ok(auth);
  assert.deepEqual(Object.keys(auth), ["state"]);
});

void test("the Hermes Settings card names the hub's one profile, webapp, on port 8643", () => {
  const hermes = getAgent("hermes");
  const url = hermes?.fields.find((f) => f.key === "apiUrl");
  const text = [url?.placeholder, hermes?.install?.code, hermes?.install?.after].join("\n");
  assert.match(String(url?.placeholder), /^http:\/\/localhost:8643\b/);
  assert.match(text, /\.hermes\/profiles\/webapp\/\.env/);
  assert.match(text, /HERMES_HOME="[^"]*\/\.hermes\/profiles\/webapp" hermes setup --portal/);
  assert.match(text, /HERMES_HOME="[^"]*\/\.hermes\/profiles\/webapp" hermes gateway/);
  assert.match(String(hermes?.install?.after), /URL http:\/\/localhost:8643\b/);
  assert.doesNotMatch(text, /8642/);
});

void test("the Hermes setup note gives `hermes portal login`", () => {
  assert.match(String(getAgent("hermes")?.setup?.manual), /hermes portal login/);
});
