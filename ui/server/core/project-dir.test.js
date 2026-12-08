// project-dir (#146): the one rule for which project a process is for, shared by config.js and
// the skill registry.
import { test } from "node:test";
import assert from "node:assert/strict";
import { projectDirFrom } from "./project-dir.js";

test("the path argument wins, then GAME_DIR, then the saved root projectDir, else null", () => {
  const base = { argv: [], env: {}, saved: undefined, cwd: "/w" };
  assert.equal(
    projectDirFrom({ ...base, argv: ["--allow=a", "p"], env: { GAME_DIR: "/g" } }),
    "/w/p",
  );
  assert.equal(projectDirFrom({ ...base, env: { GAME_DIR: "/g" }, saved: "/s" }), "/g");
  assert.equal(projectDirFrom({ ...base, env: { GAME_DIR: "" }, saved: "s" }), "/w/s");
  assert.equal(projectDirFrom({ ...base, saved: 7 }), null);
  assert.equal(projectDirFrom(base), null);
});
