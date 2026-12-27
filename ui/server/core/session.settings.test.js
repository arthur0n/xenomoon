// A project session loads the project's settings and its local file, never the owner's personal
// ~/.claude setup ("user"), so personal rules, skills and hooks stay out of the session (#112).
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
process.env.GAME_DIR = path.join(testTempDir("xenomoon-no-project-"), "none");
const { SETTING_SOURCES } = await import("./session.js");
const { SESSION_SETTINGS, SESSION_SETTINGS_JSON, SESSION_DISALLOWED_TOOLS } =
  await import("./session-settings.js");

test("the session's setting sources are project and local, without user", () => {
  assert.deepEqual([...SETTING_SOURCES], ["project", "local"]);
  assert.ok(!SETTING_SOURCES.includes(/** @type {any} */ ("user")));
});

test("the SDK query options take their setting sources from that one constant", () => {
  const src = readFileSync(new URL("./session.js", import.meta.url), "utf8");
  const lines = src.split("\n").filter((l) => /\bsettingSources\s*:/.test(l));
  assert.deepEqual(
    lines.map((l) => l.trim()),
    ["settingSources: [...SETTING_SOURCES],"],
  );
});

test("the session settings turn the commit attribution off (#161)", () => {
  assert.equal(SESSION_SETTINGS.attribution.commit, "");
  assert.equal(SESSION_SETTINGS_JSON, '{"attribution":{"commit":""}}');
});

test("the SDK query options carry those settings, once", () => {
  const src = readFileSync(new URL("./session.js", import.meta.url), "utf8");
  const lines = src.split("\n").filter((l) => /^\s*settings\s*:/.test(l));
  assert.deepEqual(
    lines.map((l) => l.trim()),
    ["settings: SESSION_SETTINGS,"],
  );
});

test("the four unused built-in tools are disallowed in every project session (#257)", () => {
  assert.deepEqual([...SESSION_DISALLOWED_TOOLS].sort(), [
    "AskUserQuestion",
    "ReportFindings",
    "ScheduleWakeup",
    "Workflow",
  ]);
  const src = readFileSync(new URL("./session.js", import.meta.url), "utf8");
  const lines = src.split("\n").filter((l) => /^\s*disallowedTools\s*:/.test(l));
  assert.deepEqual(
    lines.map((l) => l.trim()),
    ["disallowedTools: [...SESSION_DISALLOWED_TOOLS],"],
  );
});
