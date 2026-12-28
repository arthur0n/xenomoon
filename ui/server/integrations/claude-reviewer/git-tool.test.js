// #272: the Claude reviewer's read-only git tool: only reading subcommands, no option that writes,
// runs a program or reads outside the repo (also abbreviated or bundled), no secret file, no shell.
// One real git run in a temp repo the test makes; a refusal spawns nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { filterOffFlags, gitArgv, gitEnv, gitRefusal, runGit } from "./git-tool.js";
import { secretPathspecs } from "./secret-files.js";

const REFUSED = [
  ["push"],
  ["config", "user.name"],
  ["diff", "--output=/tmp/x"],
  ["diff", "--out=/tmp/x"],
  ["diff", "--ext-diff"],
  ["diff", "--textconv"],
  ["diff", "--no-index", "/etc/hosts", "a"],
  ["diff", "-C"],
  ["log", "-C50%"],
  ["diff", "-pC"],
  ["diff", "-O/etc/orderfile"],
  ["diff", "-pO/etc/orderfile"],
  ["blame", "-S", "revs.txt", "a.js"],
  ["blame", "--contents", "/etc/hosts", "a.js"],
  ["ls-files", "--exclude-from=/etc/x"],
  ["ls-files", "-X", "/etc/x"],
  ["log", "--git-dir=/elsewhere"],
  ["show", "HEAD:.env"],
  ["show", "HEAD:config/.env.local"],
  ["diff", "--", "keys/server.pem"],
  ["log", "-p", "--", "id_rsa"],
];
const ALLOWED = [
  ["diff", "main...HEAD"],
  ["diff", "--stat", "--", "src"],
  ["log", "--oneline", "-20"],
  ["log", "-Sneedle"],
  ["log", "-n5", "--format=%H %s"],
  ["ls-files", "-o"],
  ["blame", "-L1,9:a.js", "a.js"],
  ["show", "HEAD:src/app.js"],
  ["status", "--short"],
  ["merge-base", "main", "HEAD"],
  ["rev-parse", "HEAD"],
];

void test("refused: other subcommands, options that write, run a program or read outside, and secret files", () => {
  for (const args of REFUSED) assert.match(String(gitRefusal(args)), /refused/, args.join(" "));
});

void test("allowed: the reading commands a review needs", () => {
  for (const args of ALLOWED) assert.equal(gitRefusal(args), null, args.join(" "));
});

const SAFE = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "log.showSignature=false", "-c", "diff.ignoreSubmodules=all", "-c", "status.submoduleSummary=false", "-c", "protocol.allow=never", "-c", "core.attributesFile=/dev/null"]; // prettier-ignore
const FIXED_ENV = { GIT_PAGER: "cat", PAGER: "cat", GIT_OPTIONAL_LOCKS: "0", GIT_ATTR_SOURCE: "4b825dc642cb6eb9a060e54bf8d69288fbee4904", GIT_ATTR_NOSYSTEM: "1" }; // prettier-ignore

/** A fake spawn: call n answers `runs[n]` (exit code or null for a signal, stdout, stderr), default
 * exit 0 with no output; every call is recorded. @param {{ code?: number | null, out?: string, err?: string }[]} runs
 * @param {{ argv: string[], env: Record<string, string> }[]} spawned */
const fakeSpawn = (runs, spawned) =>
  /** @type {typeof import("node:child_process").spawn} */ (/** @type {unknown} */ ((/** @type {string} */ _f, /** @type {string[]} */ argv, /** @type {{ env: Record<string, string> }} */ o) => {
    const r = runs[spawned.length] ?? {};
    spawned.push({ argv, env: o.env });
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    setImmediate(() => {
      if (r.out) child.stdout.emit("data", r.out);
      if (r.err) child.stderr.emit("data", r.err);
      child.emit("close", r.code === undefined ? 0 : r.code);
    });
    return child;
  })); // prettier-ignore

/** A temp repo with a.js and b.txt committed, then both changed in the work tree.
 * @param {string} name @returns {{ dir: string, git: (...a: string[]) => void }} */
function filterRepo(name) {
  const dir = testTempDir(name);
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" }; // prettier-ignore
  const git = (/** @type {string[]} */ ...a) => void spawnSync("git", a, { cwd: dir, env });
  git("init", "-q");
  writeFileSync(path.join(dir, "a.js"), "one\n");
  writeFileSync(path.join(dir, "b.txt"), "one\n");
  git("add", "a.js", "b.txt");
  git("commit", "-q", "-m", "first");
  writeFileSync(path.join(dir, "a.js"), "two\n");
  writeFileSync(path.join(dir, "b.txt"), "two\n");
  return { dir, git };
}

/** The work-tree reads that would run a clean or process filter. */
const WORKTREE_READS = [["status", "--short"], ["diff"], ["blame", "a.js"], ["blame", "b.txt"]];

void test("the argv adds no-pager, the program settings off, no external diff or textconv, and the secret exclusions", () => {
  const ex = secretPathspecs();
  assert.deepEqual(gitArgv(["diff", "main"]), ["--no-pager", ...SAFE, "diff", "--no-ext-diff", "--no-textconv", "main", "--", ...ex]); // prettier-ignore
  assert.deepEqual(gitArgv(["log", "-p", "--", "src"]), ["--no-pager", ...SAFE, "log", "--no-ext-diff", "--no-textconv", "-p", "--", "src", ...ex]); // prettier-ignore
  assert.deepEqual(gitArgv(["rev-parse", "HEAD"], ["-c", "x.y=z"]), ["--no-pager", ...SAFE, "-c", "x.y=z", "rev-parse", "HEAD"]); // prettier-ignore
  assert.deepEqual(filterOffFlags("filter.lfs.process\0filter.lfs.required\0filter.my.drv.clean\0"), ["-c", "filter.lfs.clean=", "-c", "filter.lfs.smudge=", "-c", "filter.lfs.process=", "-c", "filter.lfs.required=false", "-c", "filter.my.drv.clean=", "-c", "filter.my.drv.smudge=", "-c", "filter.my.drv.process=", "-c", "filter.my.drv.required=false"]); // prettier-ignore
  assert.deepEqual(filterOffFlags(""), []);
});

void test("git runs in the narrowed environment it is given, without any GIT_* variable (F3)", async () => {
  /** @type {{ argv: string[], env: Record<string, string> }[]} */
  const spawned = [];
  const spawn = fakeSpawn([{ code: 1 }], spawned);
  const env = { PATH: "/bin", HOME: "/h", GIT_CONFIG_PARAMETERS: "'core.pager=evil'", GIT_EXEC_PATH: "/evil", git_dir: "/x", GIT_LITERAL_PATHSPECS: "1" }; // prettier-ignore
  assert.equal(await runGit(["status"], "/repo", { spawn, env }), "(no output)");
  assert.equal(spawned.length, 2, "the filter-driver read (none: exit 1), then the command");
  for (const s of spawned) assert.deepEqual(s.env, { PATH: "/bin", HOME: "/h", ...FIXED_ENV });
  assert.deepEqual(gitEnv({ A: "1", GIT_DIR: "/d" }), { A: "1", ...FIXED_ENV });
});

void test("a filter-driver read that fails, is killed or is cut refuses the command, which never runs (fix round 1)", async () => {
  const cases = [
    { code: 3, err: "fatal: bad config line 1" },
    { code: null },
    { code: 1, err: "error: something" },
    { code: 0, out: "x".repeat(200_001) },
  ];
  for (const first of cases) {
    /** @type {{ argv: string[], env: Record<string, string> }[]} */
    const spawned = [];
    const out = await runGit(["diff", "main...HEAD"], "/repo", { spawn: fakeSpawn([first], spawned) }); // prettier-ignore
    assert.match(out, /^git is refused: the read of the repo's filter drivers failed/, JSON.stringify(first.code)); // prettier-ignore
    assert.equal(spawned.length, 1, "the command never runs");
  }
  const named = await runGit(["diff"], "/repo", { spawn: fakeSpawn([{ code: 0, out: "filter.x.clean\0" }], []) }); // prettier-ignore
  assert.equal(named, "(no output)", "a read that names drivers lets the command run");
});

void test("a clean filter selected in .gitattributes never runs on a work-tree read (F3)", async () => {
  const { dir, git } = filterRepo("xeno-reviewer-clean-");
  writeFileSync(path.join(dir, ".gitattributes"), "*.js filter=evil\n");
  git("config", "filter.evil.clean", "touch pwned-clean; cat");
  for (const args of WORKTREE_READS) await runGit(args, dir);
  assert.equal(existsSync(path.join(dir, "pwned-clean")), false, "the clean filter ran");
  assert.match(await runGit(["diff"], dir), /\+two/, "the diff still reads");
});

void test("a process filter selected in .gitattributes never runs on a work-tree read (F3)", async () => {
  const { dir, git } = filterRepo("xeno-reviewer-process-");
  writeFileSync(path.join(dir, ".gitattributes"), "*.txt filter=proc\n");
  git("config", "filter.proc.process", "touch pwned-process");
  for (const args of WORKTREE_READS) await runGit(args, dir);
  assert.equal(existsSync(path.join(dir, "pwned-process")), false, "the process filter ran");
});

void test("the fixed layer alone (attributes from the empty tree, no driver names) keeps .gitattributes filters off", () => {
  const { dir, git } = filterRepo("xeno-reviewer-fixed-");
  writeFileSync(path.join(dir, ".gitattributes"), "*.js filter=evil\n*.txt filter=proc\n");
  git("config", "filter.evil.clean", "touch pwned-clean; cat");
  git("config", "filter.proc.process", "touch pwned-process");
  for (const args of WORKTREE_READS) spawnSync("git", gitArgv(args), { cwd: dir, env: gitEnv(process.env) }); // prettier-ignore
  assert.equal(existsSync(path.join(dir, "pwned-clean")), false, "the clean filter ran");
  assert.equal(existsSync(path.join(dir, "pwned-process")), false, "the process filter ran");
});

void test("the per-name layer turns off a driver chosen in .git/info/attributes (which git always reads)", async () => {
  const { dir, git } = filterRepo("xeno-reviewer-info-");
  mkdirSync(path.join(dir, ".git", "info"), { recursive: true });
  writeFileSync(path.join(dir, ".git", "info", "attributes"), "*.js filter=evil\n");
  git("config", "filter.evil.clean", "touch pwned-clean; cat");
  for (const args of WORKTREE_READS) await runGit(args, dir);
  assert.equal(existsSync(path.join(dir, "pwned-clean")), false, "the clean filter ran");
});

void test("a repo-wide diff, log, show, status or ls-files never returns a tracked secret file", async () => {
  const dir = testTempDir("xeno-reviewer-secrets-");
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" }; // prettier-ignore
  const git = (/** @type {string[]} */ ...a) => spawnSync("git", a, { cwd: dir, env });
  git("init", "-q");
  mkdirSync(path.join(dir, "cfg"));
  const secrets = [".env", "cfg/.ENV.local", "cfg/Server.PEM", "cfg/secrets.json", "cfg/service-account-alpha.json", "cfg/release.keystore", "cfg/id_ed25519"]; // prettier-ignore
  const write = (/** @type {string} */ tag) => {
    writeFileSync(path.join(dir, "a.js"), `plain ${tag}\n`);
    for (const f of secrets) writeFileSync(path.join(dir, f), `FAKE_SECRET ${tag}\n`);
  };
  write("one");
  git("add", "-A");
  git("commit", "-q", "-m", "first");
  write("two");
  git("add", "-A");
  git("commit", "-q", "-m", "second");
  write("three");
  git("add", "cfg/Server.PEM", "a.js");
  write("four");
  const calls = [["log", "-p"], ["log", "--raw"], ["show", "HEAD"], ["diff", "HEAD~1"], ["diff", "--cached"], ["diff"], ["diff", "HEAD~1", "HEAD", "--", "."], ["ls-files", "-s"], ["status", "--short"]]; // prettier-ignore
  for (const args of calls) {
    const out = await runGit(args, dir);
    assert.match(out, /a\.js/, args.join(" "));
    assert.doesNotMatch(out, /FAKE_SECRET|\.env|\.pem|secrets\.json|service-account|keystore|id_ed25519/i, args.join(" ")); // prettier-ignore
  }
});

void test("a refusal spawns nothing; an allowed command runs git with an argument array in the repo", async () => {
  const spawn = /** @type {typeof import("node:child_process").spawn} */ (/** @type {unknown} */ (() => assert.fail("no spawn for a refusal"))); // prettier-ignore
  assert.match(await runGit(["show", "HEAD:.env"], "/nowhere", { spawn }), /secret file/);
  for (const l of [["log", "-L1,9:a.js"], ["log", "-L", "1,9:a.js"], ["log", "-pL", "1,9:a.js"], ["show", "-L1,2:a.js"]]) // prettier-ignore
    assert.match(await runGit(l, "/nowhere", { spawn }), /-L cannot be used here; use blame .* or log -p -- <file>/, l.join(" ")); // prettier-ignore
  assert.equal(gitRefusal(["log", "-SLine"]), null, "an L inside a glued value is not -L");
  const dir = testTempDir("xeno-reviewer-git-");
  const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" }; // prettier-ignore
  const git = (/** @type {string[]} */ ...a) => spawnSync("git", a, { cwd: dir, env });
  git("init", "-q");
  writeFileSync(path.join(dir, "a.js"), "one\n");
  git("add", "a.js");
  git("commit", "-q", "-m", "first commit of alpha-app");
  assert.match(await runGit(["log", "--oneline"], dir), /first commit of alpha-app/);
  assert.match(
    await runGit(["log", "$(touch pwned)"], dir),
    /^git exited/,
    "no shell: the text is one argument",
  );
});
