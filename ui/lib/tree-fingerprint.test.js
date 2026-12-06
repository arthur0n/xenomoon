// plugin/hooks/tree-fingerprint.sh run as a real process against throwaway git repos. It prints the
// tree id of "HEAD plus the whole working tree" (top-level .xenomoon/ left out) and never touches
// the real index. The script is only spawned, never imported.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "plugin",
  "hooks",
  "tree-fingerprint.sh",
);

/** @param {string} bin */
const has = (bin) => spawnSync(bin, ["--version"]).status === 0;
const missing = ["git", "bash"].filter((b) => !has(b));
const skip = missing.length > 0 && `${missing.join(", ")} not on PATH`;

/** The child environment: a copy of ours without any inherited GIT_* key. */
function childEnv() {
  /** @type {NodeJS.ProcessEnv} */
  const e = { ...process.env };
  for (const k of Object.keys(e)) if (k.startsWith("GIT_")) delete e[k];
  return e;
}
const env = childEnv();

/** @type {string[]} */ const roots = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

/** @param {string} cwd @param {string[]} args */
function git(cwd, args) {
  const r = spawnSync("git", ["-C", cwd, ...args], { env, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

function tmp() {
  const d = mkdtempSync(path.join(os.tmpdir(), "tree-fingerprint-"));
  roots.push(d);
  return d;
}

/** A repo with one commit: a.txt, sub/b.txt, .gitignore (ignored.log), .xenomoon/state.json.
 * @param {boolean} commit */
function makeRepo(commit = true) {
  const repo = path.join(tmp(), "repo");
  mkdirSync(path.join(repo, "sub"), { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.name", "t"]);
  git(repo, ["config", "user.email", "t@example.test"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  writeFileSync(path.join(repo, "a.txt"), "a\n");
  writeFileSync(path.join(repo, "sub", "b.txt"), "b\n");
  writeFileSync(path.join(repo, ".gitignore"), "ignored.log\n");
  if (commit) {
    git(repo, ["add", "-A"]);
    git(repo, ["commit", "-q", "-m", "init"]);
  }
  return repo;
}

/** @param {string} dir @param {NodeJS.ProcessEnv} [runEnv] */
function fingerprint(dir, runEnv = env) {
  const r = spawnSync("bash", [SCRIPT, dir], { env: runEnv, encoding: "utf8" });
  return { status: r.status, out: r.stdout, err: r.stderr, id: r.stdout.trim() };
}

/** @param {string} dir */
function ok(dir) {
  const r = fingerprint(dir);
  assert.equal(r.status, 0, r.err);
  assert.match(r.id, /^[0-9a-f]{40,64}$/);
  return r.id;
}

test("clean repo: the id is the tree of HEAD", { skip }, () => {
  const repo = makeRepo();
  assert.equal(ok(repo), git(repo, ["rev-parse", "HEAD^{tree}"]));
});

test("an edit to a tracked file changes the id; staging it does not", { skip }, () => {
  const repo = makeRepo();
  const clean = ok(repo);
  writeFileSync(path.join(repo, "a.txt"), "edited\n");
  const edited = ok(repo);
  assert.notEqual(edited, clean);
  git(repo, ["add", "a.txt"]);
  assert.equal(ok(repo), edited);
});

test("a new untracked file changes the id", { skip }, () => {
  const repo = makeRepo();
  const clean = ok(repo);
  writeFileSync(path.join(repo, "new.txt"), "new\n");
  assert.notEqual(ok(repo), clean);
});

test("a file under top-level .xenomoon/ does not change the id", { skip }, () => {
  const repo = makeRepo();
  const clean = ok(repo);
  mkdirSync(path.join(repo, ".xenomoon"));
  writeFileSync(path.join(repo, ".xenomoon", "state.json"), "{}\n");
  assert.equal(ok(repo), clean);
});

test("an ignored file does not change the id", { skip }, () => {
  const repo = makeRepo();
  const clean = ok(repo);
  writeFileSync(path.join(repo, "ignored.log"), "noise\n");
  assert.equal(ok(repo), clean);
});

test("called from a sub-folder, the id is the same", { skip }, () => {
  const repo = makeRepo();
  writeFileSync(path.join(repo, "new.txt"), "new\n");
  assert.equal(ok(path.join(repo, "sub")), ok(repo));
});

test("the real index and status are unchanged by a run", { skip }, () => {
  const repo = makeRepo();
  writeFileSync(path.join(repo, "a.txt"), "edited\n");
  writeFileSync(path.join(repo, "new.txt"), "new\n");
  git(repo, ["add", "a.txt"]);
  const indexPath = path.join(repo, ".git", "index");
  const status = git(repo, ["status", "--porcelain"]);
  const index = readFileSync(indexPath);
  ok(repo);
  assert.equal(git(repo, ["status", "--porcelain"]), status);
  assert.ok(readFileSync(indexPath).equals(index));
});

/** @param {string} repo @param {string} tree @returns {string[]} the paths in the tree */
const paths = (repo, tree) =>
  spawnSync("git", ["-C", repo, "ls-tree", "-r", "-z", "--name-only", tree], {
    env,
    encoding: "utf8",
  })
    .stdout.split("\0")
    .filter(Boolean);

test("a repo that ignores .xenomoon (with untracked state) gets an id", { skip }, () => {
  const repo = makeRepo();
  writeFileSync(path.join(repo, ".gitignore"), "ignored.log\n.xenomoon\n");
  mkdirSync(path.join(repo, ".xenomoon"));
  writeFileSync(path.join(repo, ".xenomoon", "state.json"), "{}\n");
  const id = ok(repo);
  assert.deepEqual(paths(repo, id), [".gitignore", "a.txt", "sub/b.txt"]);
  writeFileSync(path.join(repo, ".xenomoon", "state.json"), "{ }\n");
  assert.equal(ok(repo), id);
  writeFileSync(path.join(repo, "new.txt"), "new\n");
  assert.notEqual(ok(repo), id);
});

test("a committed .xenomoon file stays at its HEAD content when edited", { skip }, () => {
  const repo = makeRepo();
  mkdirSync(path.join(repo, ".xenomoon"));
  writeFileSync(path.join(repo, ".xenomoon", "kept.json"), "{}\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "kept"]);
  writeFileSync(path.join(repo, ".xenomoon", "kept.json"), "edited\n");
  writeFileSync(path.join(repo, ".xenomoon", "new.json"), "{}\n");
  const id = ok(repo);
  assert.equal(id, git(repo, ["rev-parse", "HEAD^{tree}"]));
  assert.equal(
    git(repo, ["rev-parse", `${id}:.xenomoon/kept.json`]),
    git(repo, ["rev-parse", "HEAD:.xenomoon/kept.json"]),
  );
});

test("a nested sub/.xenomoon is included", { skip }, () => {
  const repo = makeRepo();
  mkdirSync(path.join(repo, "sub", ".xenomoon"));
  writeFileSync(path.join(repo, "sub", ".xenomoon", "n.json"), "{}\n");
  assert.ok(paths(repo, ok(repo)).includes("sub/.xenomoon/n.json"));
});

test("untracked names with pathspec characters are added literally", { skip }, () => {
  const repo = makeRepo();
  writeFileSync(path.join(repo, ".gitignore"), "ab.txt\n");
  const names = [
    "a*.txt",
    ":top",
    ":(exclude)x",
    "f[ab].txt",
    "with space.txt",
    "-dash.txt",
    "new\nline.txt",
    `q'uo"te.txt`,
  ];
  for (const n of [...names, "ab.txt"]) writeFileSync(path.join(repo, n), "x\n");
  const got = paths(repo, ok(repo));
  for (const n of names) assert.ok(got.includes(n), n);
  assert.ok(!got.includes("ab.txt"));
});

test(
  "a list split over several git add calls is added whole; one failed call fails",
  { skip },
  () => {
    const repo = makeRepo();
    // A real split needs over 5000 names on BSD xargs (seconds of hashing), so an xargs first on
    // PATH runs the real one with -n 2: five names make three git add calls.
    const bin = tmp();
    const real = spawnSync("sh", ["-c", "command -v xargs"], {
      env,
      encoding: "utf8",
    }).stdout.trim();
    writeFileSync(path.join(bin, "xargs"), `#!/bin/sh\nexec '${real}' -n 2 "$@"\n`, {
      mode: 0o755,
    });
    const splitEnv = { ...env, PATH: `${bin}${path.delimiter}${env.PATH}` };
    const names = ["n1.txt", "n2.txt", "n3.txt", "n4.txt", "n5.txt"];
    for (const n of names) writeFileSync(path.join(repo, n), "x\n");
    const r = fingerprint(repo, splitEnv);
    assert.equal(r.status, 0, r.err);
    const got = paths(repo, r.id);
    for (const n of names) assert.ok(got.includes(n), n);
    if (process.getuid?.() === 0) return; // root reads a mode-000 file
    chmodSync(path.join(repo, "n5.txt"), 0); // only the last call fails
    assert.equal(fingerprint(repo, splitEnv).status, 5);
  },
);

test("an empty first commit plus an untracked file gets an id", { skip }, () => {
  const repo = makeRepo(false);
  git(repo, ["commit", "-q", "--allow-empty", "-m", "empty"]);
  assert.deepEqual(paths(repo, ok(repo)), [".gitignore", "a.txt", "sub/b.txt"]);
});

test("no first commit: exit 3 and empty stdout", { skip }, () => {
  const r = fingerprint(makeRepo(false));
  assert.equal(r.status, 3);
  assert.equal(r.out, "");
});

test("not a git repository: exit 2 and empty stdout", { skip }, () => {
  const r = fingerprint(tmp());
  assert.equal(r.status, 2);
  assert.equal(r.out, "");
});

/** Repo A (the one fingerprinted) and repo B (a decoy with different content), so a leak of an
 * inherited GIT_* variable into the script shows up as B's id.
 * @returns {{ a: string, b: string, want: string }} */
function twoRepos() {
  const a = makeRepo();
  const b = makeRepo();
  writeFileSync(path.join(b, "decoy.txt"), "decoy\n");
  const want = ok(a);
  assert.notEqual(ok(b), want);
  return { a, b, want };
}

test("inherited GIT_DIR and GIT_WORK_TREE of another repo do not pick the repo", { skip }, () => {
  const { a, b, want } = twoRepos();
  const r = fingerprint(a, { ...env, GIT_DIR: path.join(b, ".git"), GIT_WORK_TREE: b });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.id, want);
});

test("an inherited GIT_WORK_TREE alone does not pick the repo", { skip }, () => {
  const { a, b, want } = twoRepos();
  const r = fingerprint(a, { ...env, GIT_WORK_TREE: b });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.id, want);
});

test("an inherited GIT_INDEX_FILE is neither used nor touched", { skip }, () => {
  const { a, want } = twoRepos();
  const absent = path.join(tmp(), "no-such-index");
  const r = fingerprint(a, { ...env, GIT_INDEX_FILE: absent });
  assert.equal(r.status, 0, r.err);
  assert.equal(r.id, want);
  assert.equal(existsSync(absent), false);
  const kept = path.join(tmp(), "kept-index");
  writeFileSync(kept, "not an index\n");
  const before = statSync(kept);
  const r2 = fingerprint(a, { ...env, GIT_INDEX_FILE: kept });
  assert.equal(r2.status, 0, r2.err);
  assert.equal(r2.id, want);
  assert.equal(readFileSync(kept, "utf8"), "not an index\n");
  assert.equal(statSync(kept).mtimeMs, before.mtimeMs);
});
