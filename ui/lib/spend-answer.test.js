// The owner's paid-commands answer (#259): read as set / answered / unasked; the one writer adds
// inside `policy` only, keeps every other setting, never removes a command, and marks the answer;
// the card writes only in a project that answers on this board. A saved command makes the gate ask.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  SPEND_ANSWERED_KEY,
  readSpendAnswer,
  spendCommandsProblem,
  spendTarget,
  writeSpendAnswer,
} from "./spend-answer.js";
import { readActionPolicy } from "./project-settings.js";
import { readCommand } from "./consequential.read.js";

const AT = "2026-12-25T10:00:00.000Z";

/** A project folder with these settings (none when null). @param {unknown} settings */
function project(settings) {
  const dir = mkdtempSync(path.join(tmpdir(), "spend-answer-"));
  if (settings !== null) {
    mkdirSync(path.join(dir, ".xenomoon"));
    writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify(settings));
  }
  return dir;
}

/** @typedef {{ onboarded?: boolean, policy: { spendPatterns?: string[] } & Record<string, unknown> }} Settings */
/** @param {string} dir @returns {Settings} */
function settingsOf(dir) {
  const raw = /** @type {unknown} */ (
    JSON.parse(readFileSync(path.join(dir, ".xenomoon", "settings.json"), "utf8"))
  );
  return /** @type {Settings} */ (raw);
}

test("readSpendAnswer: a list is set, a mark is answered, else unasked", () => {
  assert.deepEqual(readSpendAnswer(project(null)), { state: "unasked" });
  assert.deepEqual(readSpendAnswer(project({ policy: { spendPatterns: [] } })), { state: "unasked" }); // prettier-ignore
  assert.deepEqual(readSpendAnswer(project({ policy: { spendPatterns: ["gen-assets"] } })), { state: "set", patterns: ["gen-assets"] }); // prettier-ignore
  assert.deepEqual(readSpendAnswer(project({ policy: { spendPatterns: [], [SPEND_ANSWERED_KEY]: AT } })), { state: "answered", at: AT }); // prettier-ignore
});

test("writeSpendAnswer adds inside policy, keeps every other key, never removes a command, marks the answer", () => {
  const dir = project({ onboarded: true, policy: { push: "allow", spendPatterns: ["eval:real"] } });
  assert.equal(writeSpendAnswer(dir, ["gen-assets", "eval:real"], AT), "");
  assert.deepEqual(settingsOf(dir), {
    onboarded: true,
    policy: { push: "allow", spendPatterns: ["eval:real", "gen-assets"], [SPEND_ANSWERED_KEY]: AT },
  });
  // "None of them" on a list set by hand removes nothing.
  assert.equal(writeSpendAnswer(dir, [], AT), "");
  assert.deepEqual(settingsOf(dir).policy.spendPatterns, ["eval:real", "gen-assets"]);
});

test("writeSpendAnswer refuses a command under 3 characters and a policy that is no object; nothing is written", () => {
  const dir = project({ policy: { spendPatterns: [] } });
  assert.match(writeSpendAnswer(dir, ["ai"], AT), /shorter than 3/);
  assert.deepEqual(settingsOf(dir), { policy: { spendPatterns: [] } });
  const bad = project({ policy: "allow" });
  assert.match(writeSpendAnswer(bad, ["gen-assets"], AT), /"policy" is not an object/);
  assert.deepEqual(settingsOf(bad), { policy: "allow" });
});

test("writeSpendAnswer refuses a settings file it cannot parse and leaves it as it was", () => {
  const dir = project(null);
  mkdirSync(path.join(dir, ".xenomoon"));
  const file = path.join(dir, ".xenomoon", "settings.json");
  writeFileSync(file, '{"onboarded": true, "github": ');
  assert.match(writeSpendAnswer(dir, ["gen-assets"], AT), /not valid JSON/);
  assert.equal(readFileSync(file, "utf8"), '{"onboarded": true, "github": ');
});

test("a command with a line break, a control or an invisible character is refused; nothing is written", () => {
  const dir = project({ policy: { spendPatterns: [] } });
  const hidden = ["gen-assets\nrm-all", "gen\tassets", "gen\u200Bassets", "gen\u2028assets"];
  for (const c of [...hidden, "gen\u115Fassets", "gen-assets\uFE0F"])
    assert.match(writeSpendAnswer(dir, [c], AT), /control or invisible character/);
  assert.deepEqual(settingsOf(dir), { policy: { spendPatterns: [] } });
  const plain = ["npm run gen-assets", 'node "gen assets.js" && echo ok', "npm run publicação"];
  assert.equal(spendCommandsProblem(plain), "");
});

test("a saved command makes the gate ask before running it", () => {
  const dir = project({ policy: { spendPatterns: [] } });
  const spends = () =>
    readCommand("npm run gen-assets", { spendPatterns: readActionPolicy(dir).spendPatterns }).spend;
  assert.equal(spends(), false);
  writeSpendAnswer(dir, ["gen-assets"], AT);
  assert.equal(spends(), true);
});

test("spendTarget: the card's project only when it answers on this board", () => {
  const dir = project(null);
  assert.equal(spendTarget(dir, dir), dir);
  assert.equal(spendTarget(dir, project(null)), null);
  assert.equal(spendTarget(undefined, dir), null);
  assert.equal(spendTarget("relative/dir", dir), null);
});
