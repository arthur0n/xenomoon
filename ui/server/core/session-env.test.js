// buildSessionEnv: the session's variable map, built from plain objects (never the real process).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { buildSessionEnv } from "./session-env.js";
import { applyProjectGithubIdentity } from "./gh-token.js";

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
    XENOMOON_PROJECT_SESSION: "1",
    CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: "2",
  });
});

test("agent depth is always capped at 2, whatever was inherited (#305)", () => {
  assert.equal(buildSessionEnv({}).CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH, "2");
  for (const value of ["1", "5", ""])
    assert.equal(
      buildSessionEnv({ CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: value })
        .CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH,
      "2",
    );
});

test("the project-session marker is always 1, whatever was inherited (#159)", () => {
  for (const value of ["0", "", "yes"])
    assert.equal(
      buildSessionEnv({ XENOMOON_PROJECT_SESSION: value }).XENOMOON_PROJECT_SESSION,
      "1",
    );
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

test("the session env carries the project's GH_TOKEN; two projects keep their own", () => {
  /** @param {string} user @param {string} token */
  const serverEnv = (user, token) => {
    /** @type {Record<string, string | undefined>} */
    const env = { GH_TOKEN: "synthetic-machine-token" };
    applyProjectGithubIdentity({
      projectDir: `/p/${user}`,
      env,
      run: (args) => ({ status: args[3] === user ? 0 : 1, stdout: `${token}\n` }),
      readSettings: () => ({ user }),
    });
    return env;
  };
  const a = serverEnv("acme-a", "synthetic-token-a");
  const b = serverEnv("acme-b", "synthetic-token-b");
  assert.equal(a.GH_TOKEN, "synthetic-token-a");
  assert.equal(b.GH_TOKEN, "synthetic-token-b");
  assert.equal(buildSessionEnv(a).GH_TOKEN, "synthetic-token-a");
  assert.equal(buildSessionEnv(b).GH_TOKEN, "synthetic-token-b");
  assert.equal(buildSessionEnv(a).GIT_CONFIG_VALUE_1, "!gh auth git-credential");
});

test("a build after the identity call carries ours; after the block's removal none of ours", () => {
  /** @type {Record<string, string | undefined>} */
  const live = {
    PATH: "/bin",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "a.b",
    GIT_CONFIG_VALUE_0: "c",
  };
  const before = buildSessionEnv(live);
  /** @param {{ user: string } | null} settings */
  const apply = (settings) =>
    applyProjectGithubIdentity({
      projectDir: "/p/acme-api",
      env: live,
      run: () => ({ status: 0, stdout: "synthetic-project-token\n" }),
      readSettings: () => settings,
    });
  apply({ user: "acme-bot" });
  const withIdentity = buildSessionEnv(live);
  assert.equal(withIdentity.GH_TOKEN, "synthetic-project-token");
  assert.equal(withIdentity.XENOMOON_GH_IDENTITY, "acme-bot");
  assert.equal(withIdentity.GIT_CONFIG_COUNT, "3");
  assert.equal(withIdentity.GIT_CONFIG_VALUE_2, "!gh auth git-credential");
  assert.equal(before.GH_TOKEN, undefined, "a build taken before the call never sees it");
  apply(null);
  assert.deepEqual(buildSessionEnv(live), before);
});

test("session.js builds the env when a query starts, never at module load", () => {
  const source = readFileSync(new URL("./session.js", import.meta.url), "utf8");
  const moduleLevel = source.split("\n").filter((l) => /^\S.*buildSessionEnv\(/.test(l));
  assert.deepEqual(moduleLevel, [], "call buildSessionEnv(process.env) inside makeQuery's options");
  assert.match(source, /^ {6,}env: buildSessionEnv\(process\.env, PROJECT_DIR\),$/m);
});

test("the session's project folder is XENOMOON_PROJECT_DIR; an inherited one never counts (#299)", () => {
  assert.equal(buildSessionEnv({}, "/p/alpha-app").XENOMOON_PROJECT_DIR, "/p/alpha-app");
  const inherited = { XENOMOON_PROJECT_DIR: "/p/alpha-site" };
  assert.equal(buildSessionEnv(inherited, "/p/alpha-app").XENOMOON_PROJECT_DIR, "/p/alpha-app");
  assert.equal(Object.hasOwn(buildSessionEnv(inherited), "XENOMOON_PROJECT_DIR"), false);
});

test("the inherited object is not changed", () => {
  const inherited = { CLAUDE_AUTO_BACKGROUND_TASKS: "1" };
  buildSessionEnv(inherited);
  assert.deepEqual(inherited, { CLAUDE_AUTO_BACKGROUND_TASKS: "1" });
});

test("the session env holds GH_TOKEN, the marker and every GIT_CONFIG_* entry at the same index", () => {
  /** @type {Record<string, string | undefined>} */
  const live = {
    PATH: "/bin",
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "core.pager",
    GIT_CONFIG_VALUE_0: "cat",
    GIT_CONFIG_KEY_1: "user.name",
    GIT_CONFIG_VALUE_1: "someone",
  };
  applyProjectGithubIdentity({
    projectDir: "/p",
    env: live,
    run: () => ({ status: 0, stdout: "synthetic-project-token\n" }),
    readSettings: () => ({ user: "acme-bot" }),
  });
  const session = buildSessionEnv(live);
  const mine = (/** @type {Record<string, string | undefined>} */ e) =>
    Object.fromEntries(
      Object.entries(e).filter(([k]) => /^(GIT_CONFIG_|GH_TOKEN$|XENOMOON_GH_IDENTITY$)/.test(k)),
    );
  assert.equal(Object.keys(mine(live)).length, 1 + 8 + 1 + 1, "count, 4 pairs, token, marker");
  assert.deepEqual(mine(session), mine(live));
});

test("real git under the session env asks gh with the project's token, not the repo's helper", () => {
  const dir = testTempDir("session-env-git-");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const gh = join(bin, "gh");
  writeFileSync(
    gh,
    '#!/bin/sh\nif [ "$1 $2 $3" = "auth git-credential get" ]; then\n  echo username=x-access-token\n  echo "password=$GH_TOKEN"\nfi\n',
  );
  chmodSync(gh, 0o755);
  /** @type {Record<string, string | undefined>} */
  const live = {
    PATH: `${bin}:${process.env.PATH}`,
    HOME: dir,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_TERMINAL_PROMPT: "0",
  };
  const run = (/** @type {string[]} */ args) => execFileSync("git", args, { cwd: dir, env: live });
  run(["init", "-q"]);
  run([
    "config",
    "credential.helper",
    "!echo username=repo; echo password=synthetic-repo-helper; :",
  ]);
  applyProjectGithubIdentity({
    projectDir: "/p",
    env: live,
    run: () => ({ status: 0, stdout: "synthetic-project-token\n" }),
    readSettings: () => ({ user: "acme-bot" }),
  });
  const out = execFileSync("git", ["credential", "fill"], {
    cwd: dir,
    env: buildSessionEnv(live),
    input: "protocol=https\nhost=github.com\n\n",
    encoding: "utf8",
  });
  assert.match(out, /^password=synthetic-project-token$/m);
  assert.doesNotMatch(out, /synthetic-repo-helper/);
});
