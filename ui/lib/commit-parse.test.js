// plugin/hooks/commit-parse.sh read through ui/lib/commit-message.js (#5): commit_read, commit_count,
// commit_issue, commit_dir and commit_dir_count spawned in bash, with the real reader, without node, and with a node stand-in
// that prints a malformed line. The functions are only spawned, never imported.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const PARSER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "hooks",
  "commit-parse.sh",
);
const tmp = mkdtempSync(path.join(os.tmpdir(), "commit-parse-"));
after(() => {
  rmSync(tmp, { recursive: true, force: true });
});

/** Run one function of the parser on a command. @param {string} fn @param {string} cmd
 * @param {string} [PATH] @returns {string} */
function run(fn, cmd, PATH = process.env.PATH ?? "") {
  const r = spawnSync("bash", ["-c", `. "$0"; ${fn} "$1"`, PARSER, cmd], {
    encoding: "utf8",
    env: { PATH },
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

/** A PATH folder holding only the tools the hooks use, and none of node. @returns {string} */
function pathWithoutNode() {
  const dir = path.join(tmp, "no-node");
  mkdirSync(dir, { recursive: true });
  for (const bin of [
    "bash",
    "jq",
    "git",
    "grep",
    "sed",
    "wc",
    "tr",
    "head",
    "tail",
    "cat",
    "dirname",
  ]) {
    const real = spawnSync("bash", ["-c", `type -P ${bin}`], { encoding: "utf8" }).stdout.trim();
    if (real) symlinkSync(real, path.join(dir, bin));
  }
  return dir;
}

const MULTI = 'git commit -m "feat: read the subject (#75)\n\nbody cites (#9)"';
// A -C on the message's second line is message text, not an option (#5 fix round 1, F3).
const DIR_IN_MSG = `git -C "a b" commit -m 'fix (#5)\n-C /green-repo'`;
const HEREDOC = "git commit -m \"$(cat <<'EOF'\nfeat: x (#75)\nEOF\n)\"";

test("a multi-line -m: the subject's (#75), through commit_read and commit_issue", () => {
  assert.equal(run("commit_read", MULTI), "issue 75 1");
  assert.equal(run("commit_issue", MULTI), "75");
});

test("`git commit` inside the message is not a second commit", () => {
  assert.equal(run("commit_count", 'git commit -m "fix: run git commit twice (#4)"'), "1");
});

test("a heredoc message is unreadable, and cites no issue", () => {
  const line = run("commit_read", HEREDOC);
  assert.match(line, /^unreadable 1 \S/);
  assert.doesNotMatch(line, /could not run/, "the reader itself said why, not the fallback");
  assert.equal(run("commit_issue", HEREDOC), "");
});

test("node missing: unreadable, no issue, the token count kept", () => {
  const PATH = pathWithoutNode();
  assert.equal(run("commit_read", MULTI, PATH), "unreadable 1 the message reader could not run");
  assert.equal(run("commit_issue", MULTI, PATH), "");
  assert.equal(run("commit_count", `${MULTI} && git commit -m y`, PATH), "2");
  // No folder and no -C count scanned from the text: the reading is unreadable anyway.
  assert.equal(run("commit_dir", DIR_IN_MSG, PATH), "");
  assert.equal(run("commit_dir_count", DIR_IN_MSG, PATH), "0");
});

/** A PATH whose `node` is a stand-in printing `out` verbatim. @param {string} label
 * @param {string} out @returns {string} */
function fakeNode(label, out) {
  const dir = path.join(tmp, label);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "out"), out);
  writeFileSync(path.join(dir, "node"), `#!/bin/sh\ncat "${path.join(dir, "out")}"\n`);
  chmodSync(path.join(dir, "node"), 0o755);
  return `${dir}:${process.env.PATH ?? ""}`;
}

const FALLBACK = "unreadable 1 the message reader could not run";

test("a malformed reader line is unreadable, not an issue", () => {
  const PATH = fakeNode("bad-node", "issue seventy-five 1\n");
  assert.equal(run("commit_read", MULTI, PATH), FALLBACK);
  assert.equal(run("commit_issue", MULTI, PATH), "");
});

test("reader output of two lines, or two objects on one line, is unreadable", () => {
  const two = fakeNode("two-lines", '{"state":"issue","commits":1,\n"dirs":[],"issue":75}\n');
  assert.equal(run("commit_read", MULTI, two), FALLBACK);
  const both = '{"state":"issue","commits":1,"dirs":[],"issue":75}';
  assert.equal(run("commit_read", MULTI, fakeNode("two-objects", `${both} ${both}\n`)), FALLBACK);
});

test("commit_dir is the quoted -C from the reader, never a -C in the message", () => {
  assert.equal(run("commit_dir", DIR_IN_MSG), "a b");
  assert.equal(run("commit_dir_count", DIR_IN_MSG), "1");
  assert.equal(run("commit_dir", `git commit -m 'fix (#5)\n-C /green-repo'`), "");
});

/** The child environment for commit-label.sh: ours without any inherited GIT_* key.
 * @param {string} PATH */
function labelEnv(PATH) {
  /** @type {Record<string, string | undefined>} */
  const e = { ...process.env, PATH };
  for (const k of Object.keys(e)) if (k.startsWith("GIT_")) delete e[k];
  return e;
}
/** A repo whose HEAD subject is `subject`. @param {string} dir @param {string} subject */
function repoWithHead(dir, subject) {
  const env = labelEnv(process.env.PATH ?? "");
  const id = ["-c", "user.name=t", "-c", "user.email=t@t"];
  assert.equal(spawnSync("git", ["init", "-q", dir], { env }).status, 0);
  const commit = [...id, "commit", "-q", "--allow-empty", "-m", subject];
  assert.equal(spawnSync("git", ["-C", dir, ...commit], { env }).status, 0);
}

test("commit-label: a second read that fails cannot move the stamp to the hook's own repo", () => {
  const here = path.join(tmp, "label-here");
  const there = path.join(tmp, "label-there");
  repoWithHead(here, "x (#5)");
  repoWithHead(there, "x (#5)");
  const bin = path.join(tmp, "label-bin");
  mkdirSync(bin, { recursive: true });
  const calls = path.join(bin, "node-calls");
  const ghLog = path.join(bin, "gh-log");
  // node stand-in: the first read succeeds, every later one fails (as a crashed reader would).
  const json = JSON.stringify({ commits: 1, dirs: [there], state: "issue", issue: 5 });
  const node = `cat >/dev/null\n[ -e "${calls}" ] && exit 1\ntouch "${calls}"\necho '${json}'\n`;
  writeFileSync(path.join(bin, "node"), `#!/bin/sh\n${node}`);
  writeFileSync(path.join(bin, "gh"), `#!/bin/sh\necho "$(pwd -P) $*" >> "${ghLog}"\n`);
  chmodSync(path.join(bin, "node"), 0o755);
  chmodSync(path.join(bin, "gh"), 0o755);
  const r = spawnSync("bash", [path.join(path.dirname(PARSER), "commit-label.sh")], {
    cwd: here,
    env: labelEnv(`${bin}:${process.env.PATH ?? ""}`),
    input: JSON.stringify({ tool_input: { command: `git -C ${there} commit -m 'x (#5)'` } }),
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  const logged = readFileSync(ghLog, "utf8").trim();
  assert.equal(logged.split(" ")[0], realpathSync(there), logged);
});
