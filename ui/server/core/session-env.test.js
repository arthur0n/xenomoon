// buildSessionEnv: the session's variable map, built from plain objects (never the real process).
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSessionEnv } from "./session-env.js";

test("an inherited CLAUDE_AUTO_BACKGROUND_TASKS is dropped: the key is absent", () => {
  for (const value of ["1", "0", ""]) {
    const env = buildSessionEnv({ CLAUDE_AUTO_BACKGROUND_TASKS: value, OTHER: "x" });
    assert.equal(Object.hasOwn(env, "CLAUDE_AUTO_BACKGROUND_TASKS"), false);
    assert.equal(env.OTHER, "x");
  }
});

test("without inherited values the defaults are set", () => {
  const env = buildSessionEnv({});
  assert.deepEqual(env, {
    BASH_DEFAULT_TIMEOUT_MS: "600000",
    BASH_MAX_TIMEOUT_MS: "3600000",
    CLAUDE_CODE_FORK_SUBAGENT: "0",
  });
});

test("inherited Bash timeouts and fork setting win over the defaults", () => {
  const env = buildSessionEnv({
    BASH_DEFAULT_TIMEOUT_MS: "1000",
    BASH_MAX_TIMEOUT_MS: "2000",
    CLAUDE_CODE_FORK_SUBAGENT: "1",
  });
  assert.equal(env.BASH_DEFAULT_TIMEOUT_MS, "1000");
  assert.equal(env.BASH_MAX_TIMEOUT_MS, "2000");
  assert.equal(env.CLAUDE_CODE_FORK_SUBAGENT, "1");
});

test("the inherited object is not changed", () => {
  const inherited = { CLAUDE_AUTO_BACKGROUND_TASKS: "1" };
  buildSessionEnv(inherited);
  assert.deepEqual(inherited, { CLAUDE_AUTO_BACKGROUND_TASKS: "1" });
});
