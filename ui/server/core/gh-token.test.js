// applyProjectGithubIdentity with an injected gh runner and settings reader (never the real gh).
// config.js resolves a domain at import time, so status.js comes in through a dynamic import.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyProjectGithubIdentity } from "./gh-token.js";
const { currentStatus } = await import("./http/status.js");
const { installFeatures } = await import("../start/install-features.js");
installFeatures();

/** A runner that records its calls and answers with a fixed result.
 * @param {import("./gh-token.js").GhResult} result */
function fakeRun(result) {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args */
  const run = (args) => {
    calls.push(args);
    return result;
  };
  return { run, calls };
}

/** @param {string} user */
const block = (user) => () => ({ user });

/** The entries one successful call adds for `user` when the env had no GIT_CONFIG_* pairs.
 * @param {string} user */
const ours = (user) => ({
  GIT_CONFIG_COUNT: "2",
  GIT_CONFIG_KEY_0: "credential.helper",
  GIT_CONFIG_VALUE_0: "",
  GIT_CONFIG_KEY_1: "credential.helper",
  GIT_CONFIG_VALUE_1: "!gh auth git-credential",
  XENOMOON_GH_IDENTITY: user,
});

test("a github block: one gh auth token --user call, GH_TOKEN set trimmed, only {user} returned", () => {
  const { run, calls } = fakeRun({ status: 0, stdout: "synthetic-token-a\n" });
  /** @type {Record<string, string | undefined>} */
  const env = { GITHUB_TOKEN: "synthetic-other-token" };
  const out = applyProjectGithubIdentity({
    projectDir: "/p",
    env,
    run,
    readSettings: block("acme-a"),
  });
  assert.deepEqual(calls, [["auth", "token", "--user", "acme-a"]]);
  assert.equal(env.GH_TOKEN, "synthetic-token-a");
  assert.equal(env.GITHUB_TOKEN, "synthetic-other-token");
  assert.deepEqual(out, { user: "acme-a" });
});

test("no github block: gh is not called and the env is unchanged", () => {
  const { run, calls } = fakeRun({ status: 0, stdout: "synthetic-token-a" });
  /** @type {Record<string, string | undefined>} */
  const env = { GH_TOKEN: "synthetic-inherited" };
  const out = applyProjectGithubIdentity({ projectDir: "/p", env, run, readSettings: () => null });
  assert.equal(calls.length, 0);
  assert.deepEqual(env, { GH_TOKEN: "synthetic-inherited" });
  assert.equal(out, null);
});

test("a user not logged in (non-zero exit or empty output) throws naming the user and gh auth login, without the token", () => {
  for (const result of [
    { status: 1, stdout: "synthetic-leaked-token" },
    { status: 0, stdout: "  \n" },
  ]) {
    /** @type {Record<string, string | undefined>} */
    const env = {};
    const { run } = fakeRun(result);
    assert.throws(
      () =>
        applyProjectGithubIdentity({ projectDir: "/p", env, run, readSettings: block("acme-b") }),
      (/** @type {Error} */ e) =>
        e.message.includes('"acme-b"') &&
        e.message.includes("gh auth login") &&
        !e.message.includes("synthetic-leaked-token"),
    );
    assert.equal(Object.hasOwn(env, "GH_TOKEN"), false);
  }
});

test("a missing gh binary throws naming the user and how to install and log in", () => {
  const error = Object.assign(new Error("spawnSync gh ENOENT"), { code: "ENOENT" });
  const { run } = fakeRun({ status: null, stdout: "", error });
  assert.throws(
    () =>
      applyProjectGithubIdentity({ projectDir: "/p", env: {}, run, readSettings: block("acme-b") }),
    /"gh" was not found.*gh auth login.*acme-b/,
  );
});

test("a broken github block throws saying to fix the settings file, without calling gh", () => {
  const { run, calls } = fakeRun({ status: 0, stdout: "synthetic-token-a" });
  const readSettings = () => {
    throw new Error('settings.json: "github.user" is invalid');
  };
  assert.throws(
    () => applyProjectGithubIdentity({ projectDir: "/p", env: {}, run, readSettings }),
    /github\.user" is invalid.*Fix the settings file/,
  );
  assert.equal(calls.length, 0);
});

test("regression guard: /api/status never carries the token (status reads no env variable)", () => {
  const before = process.env.GH_TOKEN;
  const { run } = fakeRun({ status: 0, stdout: "synthetic-status-token" });
  try {
    applyProjectGithubIdentity({
      projectDir: "/p",
      env: process.env,
      run,
      readSettings: block("acme-a"),
    });
    assert.equal(process.env.GH_TOKEN, "synthetic-status-token");
    assert.equal(JSON.stringify(currentStatus()).includes("synthetic-status-token"), false);
  } finally {
    if (before === undefined) delete process.env.GH_TOKEN;
    else process.env.GH_TOKEN = before;
  }
});

test("the lookup is exact: the project's user, once; token trimmed; GH_TOKEN replaced, GITHUB_TOKEN kept", () => {
  for (const stdout of ["synthetic-token-a\n", "  synthetic-token-a \r\n", "synthetic-token-a"]) {
    const { run, calls } = fakeRun({ status: 0, stdout });
    const env = { GH_TOKEN: "synthetic-inherited", GITHUB_TOKEN: "synthetic-other-token" };
    applyProjectGithubIdentity({ projectDir: "/p", env, run, readSettings: block("acme-bot-a") });
    assert.deepEqual(calls, [["auth", "token", "--user", "acme-bot-a"]]);
    assert.deepEqual(env, {
      GH_TOKEN: "synthetic-token-a",
      GITHUB_TOKEN: "synthetic-other-token",
      ...ours("acme-bot-a"),
    });
  }
});

const enoent = Object.assign(new Error("spawnSync gh ENOENT synthetic-token-a"), {
  code: "ENOENT",
});
const timeout = Object.assign(new Error("spawnSync gh ETIMEDOUT synthetic-token-a"), {
  code: "ETIMEDOUT",
});
/** @type {[string, import("./gh-token.js").GhResult | null][]} */
const failures = [
  ["non-zero status with stdout", { status: 1, stdout: "synthetic-token-a leakword" }],
  ["status 0, empty stdout", { status: 0, stdout: "" }],
  ["status 0, whitespace-only stdout", { status: 0, stdout: " \t\n " }],
  ["ENOENT", { status: null, stdout: "leakword", error: enoent }],
  ["timeout", { status: null, stdout: "leakword", error: timeout }],
  ["readSettings throws", null],
];

for (const [name, result] of failures) {
  test(`failure (${name}) throws, never leaks token or output, sets no GH_TOKEN`, () => {
    const { run } = fakeRun(result ?? { status: 0, stdout: "synthetic-token-a leakword" });
    const readSettings = result
      ? block("acme-bot-a")
      : () => {
          throw new Error("settings.json: bad block");
        };
    for (const env of [{}, { GH_TOKEN: "synthetic-inherited" }]) {
      const before = { ...env };
      /** @type {Error | undefined} */
      let err;
      try {
        applyProjectGithubIdentity({ projectDir: "/p", env, run, readSettings });
      } catch (e) {
        err = /** @type {Error} */ (e);
      }
      assert.ok(err, "must throw");
      assert.ok(!err.message.includes("synthetic-token-a"), err.message);
      assert.ok(!err.message.includes("leakword"), err.message);
      if (result) assert.ok(err.message.includes("acme-bot-a"), err.message);
      // A throw leaves env exactly as it was (an inherited GH_TOKEN stays: see report).
      assert.deepEqual(env, before);
    }
  });
}

test("two projects, two env objects: each holds only its own token; no block leaves env deep-equal", () => {
  /** @type {Record<string, string | undefined>} */
  const envA = {};
  /** @type {Record<string, string | undefined>} */
  const envB = { KEEP: "x" };
  const tokens = /** @type {Record<string, string>} */ ({
    "acme-bot-a": "synthetic-token-a",
    "acme-bot-b": "synthetic-token-b",
  });
  /** @param {string} u */
  const run = (u) => fakeRun({ status: 0, stdout: `${tokens[u]}\n` }).run;
  applyProjectGithubIdentity({
    projectDir: "/a",
    env: envA,
    run: run("acme-bot-a"),
    readSettings: block("acme-bot-a"),
  });
  applyProjectGithubIdentity({
    projectDir: "/b",
    env: envB,
    run: run("acme-bot-b"),
    readSettings: block("acme-bot-b"),
  });
  assert.equal(
    process.env.GH_TOKEN === "synthetic-token-a" || process.env.GH_TOKEN === "synthetic-token-b",
    false,
  );
  assert.deepEqual(envA, { GH_TOKEN: "synthetic-token-a", ...ours("acme-bot-a") });
  assert.deepEqual(envB, { KEEP: "x", GH_TOKEN: "synthetic-token-b", ...ours("acme-bot-b") });

  const { run: off, calls } = fakeRun({ status: 0, stdout: "synthetic-token-a" });
  const env = { GH_TOKEN: "synthetic-inherited", GITHUB_TOKEN: "synthetic-g", Z: "1" };
  const copy = structuredClone(env);
  assert.equal(
    applyProjectGithubIdentity({ projectDir: "/c", env, run: off, readSettings: () => null }),
    null,
  );
  assert.equal(calls.length, 0);
  assert.deepEqual(env, copy);
});

const okRun = () => fakeRun({ status: 0, stdout: "synthetic-project-token\n" }).run;

test("a block routes git through gh: the credential helper is reset, then gh auth git-credential", () => {
  /** @type {Record<string, string | undefined>} */
  const env = { PATH: "/bin" };
  applyProjectGithubIdentity({
    projectDir: "/p",
    env,
    run: okRun(),
    readSettings: block("acme-a"),
  });
  assert.deepEqual(env, { PATH: "/bin", GH_TOKEN: "synthetic-project-token", ...ours("acme-a") });
});

test("existing GIT_CONFIG_* pairs are kept; ours go at index n and n+1, count updated", () => {
  /** @type {Record<string, string | undefined>} */
  const env = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.pager", GIT_CONFIG_VALUE_0: "cat" };
  applyProjectGithubIdentity({
    projectDir: "/p",
    env,
    run: okRun(),
    readSettings: block("acme-a"),
  });
  assert.equal(env.GIT_CONFIG_COUNT, "3");
  assert.deepEqual(
    [env.GIT_CONFIG_KEY_0, env.GIT_CONFIG_VALUE_0, env.GIT_CONFIG_KEY_1, env.GIT_CONFIG_VALUE_1],
    ["core.pager", "cat", "credential.helper", ""],
  );
  assert.deepEqual(
    [env.GIT_CONFIG_KEY_2, env.GIT_CONFIG_VALUE_2],
    ["credential.helper", "!gh auth git-credential"],
  );
});

test("calling twice on the same env adds the entries once", () => {
  /** @type {Record<string, string | undefined>} */
  const env = {};
  for (let i = 0; i < 2; i++)
    applyProjectGithubIdentity({
      projectDir: "/p",
      env,
      run: okRun(),
      readSettings: block("acme-a"),
    });
  assert.deepEqual(env, { GH_TOKEN: "synthetic-project-token", ...ours("acme-a") });
});

test("block removed (a restart heir inherits the env): our token, entries and marker go, the rest stays", () => {
  const pager = {
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "core.pager",
    GIT_CONFIG_VALUE_0: "cat",
  };
  /** @type {Record<string, string | undefined>} */
  const env = { ...pager };
  applyProjectGithubIdentity({
    projectDir: "/p",
    env,
    run: okRun(),
    readSettings: block("acme-a"),
  });
  const heir = { ...env };
  const { run, calls } = fakeRun({ status: 0, stdout: "x" });
  const out = applyProjectGithubIdentity({
    projectDir: "/p",
    env: heir,
    run,
    readSettings: () => null,
  });
  assert.equal(out, null);
  assert.equal(calls.length, 0);
  assert.deepEqual(heir, pager);
});

test("no block and no marker: a shell GH_TOKEN and a user's own identical helper pair are kept", () => {
  /** @type {Record<string, string | undefined>} */
  const env = { GH_TOKEN: "synthetic-shell-token", ...ours("x") };
  delete env.XENOMOON_GH_IDENTITY;
  const copy = { ...env };
  applyProjectGithubIdentity({ projectDir: "/p", env, run: okRun(), readSettings: () => null });
  assert.deepEqual(env, copy);
});

test("a failed lookup after an earlier success throws and leaves no token, entries or marker", () => {
  const timedOut = Object.assign(new Error("t"), { code: "ETIMEDOUT" });
  for (const result of [
    { status: 1, stdout: "" },
    { status: null, stdout: "", error: timedOut },
  ]) {
    /** @type {Record<string, string | undefined>} */
    const env = { KEEP: "1" };
    const readSettings = block("acme-a");
    applyProjectGithubIdentity({ projectDir: "/p", env, run: okRun(), readSettings });
    const { run } = fakeRun(result);
    assert.throws(() => applyProjectGithubIdentity({ projectDir: "/p", env, run, readSettings }));
    assert.deepEqual(env, { KEEP: "1" });
  }
});

test("a timed-out lookup says it timed out and after how long, without token or output", () => {
  const error = Object.assign(new Error("spawnSync gh ETIMEDOUT synthetic-project-token"), {
    code: "ETIMEDOUT",
  });
  const { run } = fakeRun({ status: null, stdout: "synthetic-project-token", error });
  assert.throws(
    () =>
      applyProjectGithubIdentity({ projectDir: "/p", env: {}, run, readSettings: block("acme-a") }),
    (/** @type {Error} */ e) =>
      /"acme-a" timed out after 10 s/.test(e.message) &&
      !e.message.includes("synthetic-project-token"),
  );
});

test("real git reads the entries: the repo's helper, then the reset, then gh auth git-credential", () => {
  const dir = mkdtempSync(join(tmpdir(), "gh-token-git-"));
  try {
    /** @param {string[]} args @param {NodeJS.ProcessEnv} env */
    const git = (args, env) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env });
    /** @type {Record<string, string | undefined>} */
    const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_NOSYSTEM: "1" };
    git(["init", "-q"], env);
    git(["config", "credential.helper", "synthetic-repo-helper"], env);
    applyProjectGithubIdentity({
      projectDir: "/p",
      env,
      run: okRun(),
      readSettings: block("acme-a"),
    });
    const out = git(["config", "--get-all", "credential.helper"], env);
    assert.deepEqual(out.split("\n"), ["synthetic-repo-helper", "", "!gh auth git-credential", ""]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
