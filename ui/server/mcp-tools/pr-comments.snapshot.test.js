// #165 F9: the PR head is copied to one tmp folder only when the fetched sha is the PR head; a
// moved head is refused with nothing left in tmp. A real local "remote" with refs/pull/1/head.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import { tmpdir } from "node:os";
import path from "node:path";
import { defaultRun } from "./publish-parts.io.js";
import { snapshotPr } from "./pr-comments.snapshot.js";

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-pr-snap-test-"));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
/** @param {string} cwd @param {string[]} args */
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, env }).toString().trim(); // prettier-ignore

const origin = path.join(scratch, "origin");
mkdirSync(origin);
git(origin, "init", "-q", "-b", "main");
writeFileSync(path.join(origin, "a.txt"), "pr head\n");
git(origin, "add", ".");
git(origin, "commit", "-q", "-m", "head");
git(origin, "update-ref", "refs/pull/1/head", "HEAD");
const head = git(origin, "rev-parse", "HEAD");
const code = path.join(scratch, "code");
git(scratch, "clone", "-q", origin, code);
const tmpRoot = path.join(scratch, "tmp");
mkdirSync(tmpRoot);

test("snapshot: the PR head at the given sha is copied into a tmp folder, nothing checked out", async () => {
  const s = await snapshotPr({ pr: 1, head, codeDir: code, run: defaultRun, tmpRoot });
  assert.ok(s.ok, JSON.stringify(s));
  assert.equal(readFileSync(path.join(s.dir, "a.txt"), "utf8"), "pr head\n");
  assert.equal(existsSync(path.join(s.dir, ".snapshot.tar")), false);
  assert.equal(git(code, "status", "--porcelain"), "");
  await s.remove();
  assert.deepEqual(readdirSync(tmpRoot), []);
});

test("snapshot: a fetched sha other than the PR head is refused, nothing left in tmp", async () => {
  const s = await snapshotPr({ pr: 1, head: "f".repeat(40), codeDir: code, run: defaultRun, tmpRoot }); // prettier-ignore
  assert.equal(s.ok, false);
  assert.match(s.ok ? "" : s.message, /head moved/);
  assert.deepEqual(readdirSync(tmpRoot), []);
});

test("snapshot: a failed fetch is refused, nothing left in tmp", async () => {
  const s = await snapshotPr({ pr: 9, head, codeDir: code, run: defaultRun, tmpRoot });
  assert.equal(s.ok, false);
  assert.match(s.ok ? "" : s.message, /git fetch of PR #9 failed/);
  assert.deepEqual(readdirSync(tmpRoot), []);
});

test("snapshot: a stop seen after the fetch, the rev-parse or the archive starts no later command, nothing left in tmp", async () => {
  for (const after of [1, 2, 3]) {
    /** @type {string[]} */ const ran = [];
    /** @type {import("./publish-parts.io.js").Run} */
    const run = (cmd, args, opts) => (ran.push(`${cmd} ${args[0]}`), defaultRun(cmd, args, opts));
    const s = await snapshotPr({ pr: 1, head, codeDir: code, run, tmpRoot, stopped: () => ran.length >= after }); // prettier-ignore
    assert.equal(s.ok, false, `stop after ${after}`);
    assert.match(s.ok ? "" : s.message, /stopped \(paused\)/);
    assert.equal(ran.length, after, ran.join(", "));
    assert.deepEqual(readdirSync(tmpRoot), []);
  }
});
