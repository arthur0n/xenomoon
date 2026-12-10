// issuekit-lib (#114 fix round 1): the opt-in timeout of `run`, the project-only config, and
// the pinned identity read from a given config. No gh: `run` drives node itself, and the
// pinned-identity test puts a fake `gh` first on PATH that logs every call.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { maybeSwitchUser, projectConfig, run } from "./issuekit-lib.js";

test("run with a timeout stops a process that sleeps, quickly, and says it timed out", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xeno-runtimeout-"));
  const t0 = Date.now();
  const r = run(process.execPath, ["-e", "setTimeout(() => {}, 3000)"], {
    allowFail: true,
    cwd: dir,
    timeout: 100,
  });
  assert.ok(Date.now() - t0 < 2000, "stopped well before the 3 s sleep ended");
  assert.notEqual(r.status, 0);
  assert.match(r.err, /timed out after 100 ms and was stopped/);
  assert.throws(
    () => run(process.execPath, ["-e", "setTimeout(() => {}, 3000)"], { cwd: dir, timeout: 100 }),
    /timed out after 100 ms/,
  );
});

test("run without a timeout is unchanged: the process runs to its end", () => {
  const r = run(process.execPath, ["-e", "setTimeout(() => console.log('done'), 50)"]);
  assert.deepEqual([r.status, r.out], [0, "done"]);
});

/** Runs `fn` with git cut off from the machine's configuration (no global or system config, no
 * inherited repository pointers) and restores every variable after. The real `run` inside
 * `projectConfig` reads process.env, so the isolation covers it too. @template T @param {() => T} fn */
function withIsolatedGit(fn) {
  /** @type {Record<string, string | undefined>} */
  const want = {
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_DIR: undefined,
    GIT_WORK_TREE: undefined,
    GIT_INDEX_FILE: undefined,
  };
  const saved = Object.keys(want).map((k) => [k, process.env[k]]);
  for (const [k, v] of Object.entries(want)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  try {
    return fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[/** @type {string} */ (k)];
      else process.env[/** @type {string} */ (k)] = v;
    }
  }
}

/** `git init` in `dir` under the isolated environment; the test stops here if it did not exit 0.
 * @param {string} dir */
function gitInit(dir) {
  const r = run("git", ["init", "-q"], { cwd: dir, allowFail: true });
  assert.equal(r.status, 0, `git init failed: ${r.err}`);
}

test("run with an env gives the child exactly that env", () => {
  const code = "process.stdout.write(`${process.env.RUN_ENV_PROBE}|${process.env.HOME ?? ''}`)";
  const r = run(process.execPath, ["-e", code], { env: { RUN_ENV_PROBE: "given" } });
  assert.equal(r.out, "given|");
});

test("projectConfig: the project's own config counts, a parent folder's outside its git repo does not", () => {
  withIsolatedGit(() => {
    const root = mkdtempSync(path.join(tmpdir(), "xeno-projcfg-"));
    const proj = path.join(root, "app");
    mkdirSync(proj);
    writeFileSync(path.join(root, ".issuekit.json"), '{"repo":"parent/other"}');
    gitInit(proj);
    assert.equal(projectConfig(proj), null);
    const sub = path.join(proj, "src");
    mkdirSync(sub);
    writeFileSync(path.join(proj, ".issuekit.json"), '{"repo":"proj/app"}');
    assert.equal(projectConfig(sub)?.cfg.repo, "proj/app");
  });
});

test("G1 projectConfig through a symlinked project folder finds the config at the physical repo root", () => {
  withIsolatedGit(() => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-projlink-")));
    const repo = path.join(root, "repos", "app");
    mkdirSync(path.join(repo, "src"), { recursive: true });
    gitInit(repo);
    writeFileSync(path.join(repo, ".issuekit.json"), '{"repo":"proj/app","ghUser":"proj-bot"}');
    mkdirSync(path.join(root, "links"));
    symlinkSync(path.join(repo, "src"), path.join(root, "links", "app"));
    const c = projectConfig(path.join(root, "links", "app"));
    assert.deepEqual(c?.cfg, { repo: "proj/app", ghUser: "proj-bot" });
  });
});

test("maybeSwitchUser with a given config uses its ghUser; a refused switch throws with what to do", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xeno-switch-"));
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const log = path.join(root, "gh.log");
  const fake = path.join(bin, "gh");
  writeFileSync(
    fake,
    `#!/bin/sh\necho "$*" >> "${log}"\ncase "$*" in\n  "auth switch"*) echo "no such account" >&2; exit 1;;\n  "api user"*) echo human;;\nesac\n`,
  );
  chmodSync(fake, 0o755);
  const savedPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${savedPath ?? ""}`;
  try {
    assert.throws(() => {
      maybeSwitchUser({}, { config: { cfg: { ghUser: "proj-bot" } } });
    }, /"proj-bot" could not be activated.*land as human.*gh auth login --user proj-bot/);
    maybeSwitchUser({}, { config: null });
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), [
      "auth switch --user proj-bot",
      "api user -q .login",
    ]);
  } finally {
    process.env.PATH = savedPath;
  }
});

test("G3 maybeSwitchUser with --user never reads the config: a malformed .issuekit.json in the cwd does not throw", () => {
  const root = mkdtempSync(path.join(tmpdir(), "xeno-userflag-"));
  const bin = path.join(root, "bin");
  const cwd = path.join(root, "proj");
  mkdirSync(bin);
  mkdirSync(cwd);
  writeFileSync(path.join(cwd, ".issuekit.json"), "{ not json");
  const log = path.join(root, "gh.log");
  const fake = path.join(bin, "gh");
  writeFileSync(fake, `#!/bin/sh\necho "$*" >> "${log}"\nexit 0\n`);
  chmodSync(fake, 0o755);
  const savedPath = process.env.PATH;
  const savedCwd = process.cwd();
  process.env.PATH = `${bin}${path.delimiter}${savedPath ?? ""}`;
  process.chdir(cwd);
  try {
    maybeSwitchUser({ user: "x" });
    assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), ["auth switch --user x"]);
    assert.throws(() => {
      maybeSwitchUser({});
    }, /is not valid JSON/);
  } finally {
    process.chdir(savedCwd);
    process.env.PATH = savedPath;
  }
});
