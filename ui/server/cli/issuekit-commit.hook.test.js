// issuekit commit in a repo with its own pre-commit hook: the staged change is ONE commit, because
// the hook judges the change as a whole (here: source and docs change together). A repo git runs no
// pre-commit hook in still gets the split (#138). Real git; the gate and gh are fakes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { cmdCommit } from "./issuekit-commit.js";
import { run } from "./issuekit-lib.js";

process.env.GIT_CONFIG_GLOBAL = "/dev/null"; // no hooks path of the machine's own

/** @param {string} cwd @param {string[]} args */
const g = (cwd, ...args) => run("git", args, { cwd }).out;

/** Refuses a commit with source and no docs, and one with docs and no source. */
const PAIRED = `#!/bin/sh
f=$(git diff --cached --name-only)
src=$(echo "$f" | grep -c '^src/')
docs=$(echo "$f" | grep -c '^docs/')
if [ "$src" -gt 0 ] && [ "$docs" -eq 0 ]; then echo "source without docs" >&2; exit 1; fi
if [ "$docs" -gt 0 ] && [ "$src" -eq 0 ]; then echo "docs without source" >&2; exit 1; fi
`;

/** @param {string} file @param {string} body @param {number} [mode] */
function put(file, body, mode = 0o644) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, body, { mode });
}

/** A repo with one commit; `setup` adds its hook. */
function repo(/** @type {(dir: string) => void} */ setup) {
  const dir = path.join(testTempDir("issuekit-hook-"), "repo");
  mkdirSync(dir);
  g(dir, "init", "-q");
  g(dir, "config", "user.email", "t@example.invalid");
  g(dir, "config", "user.name", "t");
  g(dir, "commit", "-q", "--allow-empty", "-m", "base");
  setup(dir);
  return dir;
}

/** Stage source, test and docs in `dir`, commit them for #5 from `from`; the new subjects. */
function commit(/** @type {string} */ dir, from = dir) {
  const base = g(dir, "rev-parse", "HEAD");
  for (const f of ["src/a.js", "src/a.test.js", "docs/a.md"]) put(path.join(dir, f), `${f}\n`);
  g(dir, "add", "src", "docs");
  const before = process.cwd();
  const log = console.log;
  console.log = () => undefined;
  process.chdir(from);
  try {
    cmdCommit(
      "5",
      { repo: "o/r", m: "fix: a thing (#5)\n\nbody" },
      {
        folderRepo: () => ({ repo: "o/r", err: "" }),
        askGate: () => ({ decision: "allow", reason: "" }),
        gh: (args) => ({ status: 0, out: args[0] === "label" ? "[]" : "", err: "" }),
      },
    );
  } finally {
    console.log = log;
    process.chdir(before);
  }
  return g(dir, "log", "--reverse", "--format=%s", `${base}..HEAD`).split("\n");
}

const ONE = ["fix: a thing (#5)"];
const SPLIT = ["fix: a thing (#5)", "test: a thing (#5)", "docs: a thing (#5)"];

test("a pre-commit hook in .git/hooks: one commit with the whole change and the message as given", () => {
  const dir = repo((d) => {
    put(path.join(d, ".git/hooks/pre-commit"), PAIRED, 0o755);
  });
  assert.deepEqual(commit(dir), ONE);
  assert.equal(g(dir, "log", "-1", "--format=%b"), "body");
  assert.deepEqual(g(dir, "show", "--name-only", "--format=", "HEAD").split("\n"), ["docs/a.md", "src/a.js", "src/a.test.js"]); // prettier-ignore
});

test("a pre-commit hook under a relative core.hooksPath, also from a subfolder: one commit", () => {
  const dir = repo((d) => {
    put(path.join(d, ".githooks/pre-commit"), PAIRED, 0o755);
    g(d, "config", "core.hooksPath", ".githooks");
    mkdirSync(path.join(d, "src"));
  });
  assert.deepEqual(commit(dir, path.join(dir, "src")), ONE);
});

test("the main checkout's hook, seen from a linked worktree: one commit", () => {
  const dir = repo((d) => {
    put(path.join(d, ".git/hooks/pre-commit"), PAIRED, 0o755);
  });
  const tree = path.join(dir, "..", "tree");
  g(dir, "worktree", "add", "-q", "-b", "fix/5-x", tree);
  assert.deepEqual(commit(tree), ONE);
});

/** husky 9: a wrapper for every hook, which runs the project's file of that name when there is one. */
const husky = (/** @type {string} */ d) => {
  const wrapper = '#!/bin/sh\ns="$(dirname "$(dirname "$0")")/pre-commit"\n[ -f "$s" ] || exit 0\nsh -e "$s"\n'; // prettier-ignore
  put(path.join(d, ".husky/_/pre-commit"), wrapper, 0o755);
  g(d, "config", "core.hooksPath", ".husky/_");
};

test("husky with a project pre-commit: one commit", () => {
  const dir = repo((d) => {
    husky(d);
    put(path.join(d, ".husky/pre-commit"), PAIRED);
  });
  assert.deepEqual(commit(dir), ONE);
});

test("no pre-commit hook that git runs (none, not executable, husky with none of the project's): the split stays", () => {
  assert.deepEqual(commit(repo(() => undefined)), SPLIT);
  const off = repo((d) => {
    put(path.join(d, ".git/hooks/pre-commit"), PAIRED);
  });
  assert.deepEqual(commit(off), SPLIT);
  assert.deepEqual(commit(repo(husky)), SPLIT);
});
