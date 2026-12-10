// issuekit commit at the parent of a one-child workspace (#140): it commits in the child and says
// so; with two children the parent is not a commit folder, as today. End to end with a fake `gh`
// on PATH that logs its argv; git runs in a temp child repo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "issuekit.js");
const CODE = "acme-co/acme-api";
const FAKE_GH = `#!/bin/sh
case "$1 $2" in
  "repo view") echo ${CODE} ;;
  "issue view") exit 1 ;;
esac
exit 0
`;

/** A workspace parent (settings with issues in acme-co/acme-issues) whose manifest lists the
 * child `acme-api` (a git repo with one staged file) plus `extra` names. @param {string[]} extra */
function workspace(extra) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "ik-only-commit-")));
  const child = path.join(root, "acme-api");
  const bin = path.join(root, "bin");
  for (const d of [path.join(root, ".xenomoon"), child, bin, path.join(root, "home")]) mkdirSync(d);
  writeFileSync(path.join(bin, "gh"), FAKE_GH, { mode: 0o755 });
  const repos = ["acme-api", ...extra].map((n) => ({ name: n, path: n, remote: `git@github.com:acme-co/${n}.git` })); // prettier-ignore
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  const github = { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: "acme-co/acme-issues" }; // prettier-ignore
  writeFileSync(path.join(root, ".xenomoon", "settings.json"), JSON.stringify({ github }));
  const env = { PATH: `${bin}:${process.env.PATH ?? ""}`, XENOMOON_GH_IDENTITY: "acme-bot", HOME: path.join(root, "home"), GIT_CONFIG_NOSYSTEM: "1" }; // prettier-ignore
  const git = (/** @type {string[]} */ ...args) => {
    const r = spawnSync("git", args, { cwd: child, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Dev");
  git("config", "user.email", "dev@example.invalid");
  git("remote", "add", "origin", `https://github.com/${CODE}.git`);
  writeFileSync(path.join(child, "a.txt"), "a\n");
  git("add", "a.txt");
  const commit = (cwd = root) =>
    spawnSync(process.execPath, [CLI, "commit", "56", "-m", "fix: a thing", "--force", "--reason", "test run"], { cwd, env, encoding: "utf8" }); // prettier-ignore
  return { root, child, git, commit };
}

test("one child: commit at the parent lands in the child and prints that folder", () => {
  const w = workspace([]);
  try {
    const r = w.commit();
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(w.git("log", "-1", "--pretty=%s"), "fix: a thing (issue 56)");
    assert.match(r.stdout, new RegExp(`^  in ${w.child} \\(the only repo of this workspace\\)$`, "m")); // prettier-ignore
  } finally {
    rmSync(w.root, { recursive: true, force: true });
  }
});

test("two children: commit at the parent is refused as today and the child gets no commit", () => {
  const w = workspace(["acme-web"]);
  try {
    const r = w.commit();
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, new RegExp(`cannot be checked: ${w.root} is not a git repository`));
    assert.equal(w.git("rev-list", "--all", "--count"), "0");
  } finally {
    rmSync(w.root, { recursive: true, force: true });
  }
});

test("one child: commit in its sibling worktree lands on the worktree's branch, the main checkout keeps its HEAD", () => {
  const w = workspace([]);
  try {
    w.git("commit", "-q", "-m", "base");
    const wt = path.join(w.root, "acme-api-56");
    w.git("worktree", "add", "-q", "-b", "fix/56", wt);
    const mainHead = w.git("rev-parse", "HEAD");
    writeFileSync(path.join(wt, "b.txt"), "b\n");
    w.git("-C", wt, "add", "b.txt");
    const r = w.commit(wt);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(w.git("-C", wt, "log", "-1", "--pretty=%s"), "fix: a thing (issue 56)");
    assert.equal(w.git("-C", wt, "rev-parse", "--abbrev-ref", "HEAD"), "fix/56");
    assert.notEqual(w.git("-C", wt, "rev-parse", "HEAD"), mainHead);
    assert.equal(w.git("rev-parse", "HEAD"), mainHead);
    assert.equal(w.git("diff", "--cached", "--name-only"), "");
  } finally {
    rmSync(w.root, { recursive: true, force: true });
  }
});
