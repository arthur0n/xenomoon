// The Hermes half: where a profile's brain lives and how it is selected. Which profile this
// install uses is cli/hermes-identity.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { portFromUrl, hermesHome, hermesLoginCommand } from "./hermes-profile.js";

test("the login command is `hermes portal login` under the profile's HERMES_HOME", () => {
  assert.equal(
    hermesLoginCommand("webapp"),
    `HERMES_HOME="${hermesHome("webapp")}" hermes portal login`,
  );
  // The legacy shared home needs no prefix.
  assert.equal(hermesLoginCommand("default"), "hermes portal login");
});

test("the legacy shared home has no profile directory", () => {
  // `default` is the upstream side's `~/.hermes`: no HERMES_HOME override.
  assert.equal(hermesHome("default"), null);
});

test("a gateway url yields its port, and junk yields null", () => {
  assert.equal(portFromUrl("http://localhost:8643"), 8643);
  assert.equal(portFromUrl(null), null);
  assert.equal(portFromUrl("http://localhost"), null);
});
