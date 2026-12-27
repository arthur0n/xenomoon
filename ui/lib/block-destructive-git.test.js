// The destructive-git guard lets by one undo of a staging, `git restore --staged <files>`, when it is
// the whole command and every named working copy equals its staged copy; every other form it
// refused stays refused. The real hook script runs against one throwaway repo.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJSON } from "./json.js";
import { testTempDir } from "./test-temp-dir.js";

const HOOK = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  ...["..", "..", "plugin", "hooks", "block-destructive-git.sh"],
);
/** A git with no user or system config, so the machine's own setup cannot change the result. */
const ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: os.devNull,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.invalid",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.invalid",
};
/** The files whose staging the undo may drop: changed, new, deleted, a space, a leading dash. */
const SAFE = ["changed.txt", "new.txt", "gone.txt", "with space.txt", "-dash.txt"];
/** A tracked name with a vertical tab inside: the hook must not read it as two names. */
const VT_NAME = "a\u000bb";

/** @type {string} */
let repo = "";

/** @param {...string} args @returns {string} */
const git = (...args) => execFileSync("git", args, { cwd: repo, env: ENV, encoding: "utf8" });
/** @param {string} name @param {string} text */
const put = (name, text) => {
  writeFileSync(path.join(repo, name), text);
};

/** @typedef {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} Decision */

/** The hook's decision on `command` run in `cwd` ("none" when it says nothing), with its reason.
 * @param {string} command @param {string | undefined} [cwd]
 * @returns {Promise<{ decision: string, reason: string }>} */
function judge(command, cwd = repo) {
  const payload = JSON.stringify({ tool_name: "Bash", tool_input: { command }, ...(cwd ? { cwd } : {}) }); // prettier-ignore
  return new Promise((resolve, reject) => {
    const child = spawn("bash", [HOOK], { env: ENV });
    let stdout = "";
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) reject(new Error(`hook exited ${String(code)}`));
      else if (!stdout.trim()) resolve({ decision: "none", reason: "" });
      else {
        const out = /** @type {Decision} */ (parseJSON(stdout)).hookSpecificOutput;
        resolve({ decision: out.permissionDecision, reason: out.permissionDecisionReason });
      }
    });
    child.stdin.end(payload);
  });
}

/** The commands whose decision is not `want`, judged at once. @param {string[]} cmds
 * @param {string} want @param {string} [cwd] @returns {Promise<string[]>} */
async function notJudged(cmds, want, cwd) {
  const got = await Promise.all(cmds.map((c) => judge(c, cwd)));
  return cmds.filter((_, i) => got[i]?.decision !== want);
}

/** @param {string[]} names @returns {Record<string, string>} each file's content hash, or "absent" */
function hashes(names) {
  return Object.fromEntries(
    names.map((n) => {
      const p = path.join(repo, n);
      return [n, existsSync(p) ? createHash("sha1").update(readFileSync(p)).digest("hex") : "absent"]; // prettier-ignore
    }),
  );
}

before(() => {
  repo = testTempDir("unstage-");
  git("init", "-q");
  const tracked = ["changed.txt", "gone.txt", "with space.txt", "-dash.txt", "edited.txt", VT_NAME]; // prettier-ignore
  const more = ["deleted-again.txt", "assumed.txt", "skipped.txt", "ext.txt"];
  for (const n of [...tracked, ...more]) put(n, `A ${n}\n`);
  git("add", "--", ...tracked, ...more);
  git("commit", "-q", "-m", "base");
  // Staged copies B; the safe ones keep B in the working copy.
  for (const n of ["changed.txt", "with space.txt", "-dash.txt", "new.txt", ...more, "edited.txt"])
    put(n, `B ${n}\n`);
  git("add", "--", "changed.txt", "with space.txt", "-dash.txt", "new.txt", "edited.txt", ...more);
  git("rm", "-q", "--", "gone.txt");
  mkdirSync(path.join(repo, "sub"));
  put("sub/ok.txt", "B ok\n");
  git("add", "--", "sub/ok.txt");
  // A name that holds a vertical tab, staged B, working C: bash passes it as one name.
  put(VT_NAME, "B vt\n");
  git("add", "--", VT_NAME);
  put(VT_NAME, "C vt\n");
  // Edited or deleted again after the staging: the staged copy B exists nowhere else.
  put("edited.txt", "C edited\n");
  unlinkSync(path.join(repo, "deleted-again.txt"));
  // F1: assume-unchanged hides the edit from diff.
  git("update-index", "--assume-unchanged", "--", "assumed.txt");
  put("assumed.txt", "C assumed\n");
  // F2: skip-worktree with the working copy gone.
  git("update-index", "--skip-worktree", "--", "skipped.txt");
  unlinkSync(path.join(repo, "skipped.txt"));
  // F3: an external diff and a textconv that call every pair equal.
  put("ext.txt", "C ext\n");
  git("config", "diff.external", "true");
  git("config", "diff.trustExitCode", "true");
  git("config", "diff.same.textconv", "true");
  writeFileSync(path.join(repo, ".git", "info", "attributes"), "ext.txt diff=same\n");
});

test("the undo passes with no prompt for a changed, new, deleted, spaced and dash-led staged file", async () => {
  const cmds = [
    "git restore --staged changed.txt new.txt gone.txt",
    "rtk git restore --staged 'with space.txt'",
    "git restore --staged -- -dash.txt",
    "git restore --staged -- 'with space.txt' changed.txt",
  ];
  assert.deepEqual(await notJudged(cmds, "allow"), []);
});

test("a file edited or deleted again after the staging stays refused", async () => {
  const cmds = ["edited.txt", "deleted-again.txt", "changed.txt edited.txt"].map((n) => `git restore --staged ${n}`); // prettier-ignore
  assert.deepEqual(await notJudged(cmds, "deny"), []);
  assert.match((await judge("git restore --staged edited.txt")).reason, /edited or deleted again after the staging stays refused .*: the owner undoes that staging\./); // prettier-ignore
});

test("F1: an assume-unchanged file edited after the staging is refused", async () => {
  assert.equal((await judge("git restore --staged assumed.txt")).decision, "deny");
});

test("F2: a skip-worktree file whose working copy is gone is refused", async () => {
  assert.equal((await judge("git restore --staged skipped.txt")).decision, "deny");
});

test("F3: a trusted external diff or textconv that calls the copies equal is not believed", async () => {
  assert.equal((await judge("git restore --staged ext.txt")).decision, "deny");
});

test("every other restore form, chain, name shape and cwd stays refused", async () => {
  const cmds = [
    "git restore --staged -W changed.txt",
    "git restore --staged --worktree changed.txt",
    "git restore -W --staged changed.txt",
    "git restore --staged -s HEAD changed.txt",
    "git restore --staged --source HEAD changed.txt",
    "git restore --staged --source=HEAD changed.txt",
    "git restore -S changed.txt",
    "git restore -SW changed.txt",
    "git restore --staged changed.txt -W",
    "git restore --staged changed.txt --worktree new.txt",
    "git restore --staged '-W' changed.txt",
    "git restore --staged '--worktree' changed.txt",
    "git restore --staged changed.txt -- new.txt",
    "X=1 git restore --staged changed.txt",
    "cd x && git restore --staged changed.txt",
    "git restore --staged changed.txt; ls",
    "git restore --staged changed.txt | cat",
    "git restore --staged changed.txt > out",
    "git restore --staged $(echo changed.txt)",
    "git restore --staged changed.txt\nls",
    'git restore --staged "changed.txt"',
    "git restore --staged",
    "git restore --staged .",
    "git restore --staged ..",
    "git restore --staged ./",
    "git restore --staged x/../changed.txt",
    "git restore --staged *.txt",
    "git restore --staged '*.txt'",
    "git restore --staged ':/changed.txt'",
    "git restore --staged changed.txt'new.txt'",
  ];
  // In a folder whose every staged file is safe, a whole folder or a pattern is still refused.
  const sub = path.join(repo, "sub");
  const whole = ["git restore --staged .", "git restore --staged ./", "git restore --staged *.txt", "git restore --staged 'o?.txt'"]; // prettier-ignore
  const [leaks, subLeaks, subOk, noCwd, badCwd] = await Promise.all([
    notJudged(cmds, "deny"),
    notJudged(whole, "deny", sub),
    notJudged(["git restore --staged ok.txt"], "allow", sub),
    notJudged(["git restore --staged changed.txt"], "deny", ""),
    notJudged(["git restore --staged changed.txt"], "deny", path.join(repo, "nope")),
  ]);
  assert.deepEqual(
    { leaks, subLeaks, subOk, noCwd, badCwd },
    { leaks: [], subLeaks: [], subOk: [], noCwd: [], badCwd: [] },
  );
});

test("only a plain space separates names: a control character or other whitespace is refused", async () => {
  const cmds = [
    `git restore --staged ${VT_NAME}`,
    "git restore --staged changed.txt\fnew.txt",
    "git restore --staged changed.txt\tnew.txt",
    "git restore --staged changed.txt\u00a0new.txt",
    "git restore --staged 'with\tspace.txt'",
    "git restore --staged 'with\u00a0space.txt'",
  ];
  assert.deepEqual(await notJudged(cmds, "deny"), []);
});

test("every reset, stash and clean stays refused; a plain restore still asks", async () => {
  const cmds = ["git reset", "git reset -- changed.txt", "git reset --hard", "git stash", "git stash pop", "git clean -fd"]; // prettier-ignore
  assert.deepEqual(await notJudged(cmds, "deny"), []);
  assert.equal((await judge("git restore changed.txt")).decision, "ask");
});

test("the refusal text names the allowed undo", async () => {
  assert.match(
    (await judge("git reset")).reason,
    /`git restore --staged <files>` alone on one line/,
  );
});

// Last: it changes the repo the tests above read.
test("the allowed undo leaves nothing staged and every file's content as it was", () => {
  const was = hashes(SAFE);
  git("restore", "--staged", "--", ...SAFE);
  assert.equal(git("diff", "--cached", "--name-only", "--", ...SAFE), "");
  assert.deepEqual(hashes(SAFE), was);
});
