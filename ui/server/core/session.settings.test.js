// A project session loads the project's settings and its local file, never the owner's personal
// ~/.claude setup ("user"), so personal rules, skills and hooks stay out of the session (#112).
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
process.env.GAME_DIR = path.join(os.tmpdir(), `xenomoon-no-project-${process.pid}-${Date.now()}`);
const { SETTING_SOURCES } = await import("./session.js");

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
