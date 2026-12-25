// #272: the Claude reviewer's read-only git tool: only reading subcommands, no option that writes,
// runs a program or reads outside the repo (also abbreviated or bundled), no secret file, no shell.
// One real git run in a temp repo the test makes; a refusal spawns nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gitArgv, gitRefusal, runGit } from "./git-tool.js";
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

void test("the argv adds no-pager, no fsmonitor, no external diff or textconv, and the secret exclusions", () => {
  const ex = secretPathspecs();
  assert.deepEqual(gitArgv(["diff", "main"]), ["--no-pager", "-c", "core.fsmonitor=false", "diff", "--no-ext-diff", "--no-textconv", "main", "--", ...ex]); // prettier-ignore
  assert.deepEqual(gitArgv(["log", "-p", "--", "src"]), ["--no-pager", "-c", "core.fsmonitor=false", "log", "--no-ext-diff", "--no-textconv", "-p", "--", "src", ...ex]); // prettier-ignore
  assert.deepEqual(gitArgv(["rev-parse", "HEAD"]), ["--no-pager", "-c", "core.fsmonitor=false", "rev-parse", "HEAD"]); // prettier-ignore
});

void test("a repo-wide diff, log, show, status or ls-files never returns a tracked secret file", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xeno-reviewer-secrets-"));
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
  const dir = mkdtempSync(path.join(tmpdir(), "xeno-reviewer-git-"));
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
