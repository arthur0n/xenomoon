// plugin/hooks/commit-parse.sh read through ui/lib/commit-message.js (#5): commit_read, commit_count,
// commit_issue, commit_dir and commit_dir_count spawned in bash, with the real reader, without node, and with a node stand-in
// that prints a malformed line. The functions are only spawned, never imported.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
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
import { readCommit } from "./commit-message.js";
import { ISSUES_REPO, acmeRepo, childEnv, skip, writeGh } from "./commit-gate-test-support.js";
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

test("#140: commit_dir follows a leading cd; an unreadable cd gives no folder and a reason", () => {
  assert.equal(run("commit_dir", `cd "a b" && git -C sub commit -m 'x (#5)'`), "a b/sub");
  assert.equal(run("commit_dir_why", `cd "a b" && git -C sub commit -m 'x (#5)'`), "");
  const unknown = `cd "$X" && git commit -m 'x (#5)'`;
  assert.equal(run("commit_dir", unknown), "");
  assert.match(run("commit_dir_why", unknown), /expansion/);
  // A reader line without the folder fields is not a reading.
  const old = fakeNode("no-dir", '{"state":"issue","commits":1,"dirs":[],"issue":75}\n');
  assert.equal(run("commit_read", MULTI, old), FALLBACK);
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
  const json = JSON.stringify({
    commits: 1,
    dirs: [there],
    dir: there,
    dirWhy: null,
    issuesRepo: "",
    ref: "(#5)",
    state: "issue",
    issue: 5,
  });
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

// #140: the issue form of the folder the commit runs in. A fake git on PATH logs every call and
// answers `remote get-url origin` with the code repo, so "no block asks no remote" is observable
// (the settings lookup's own worktree probe, project-settings.js resolveProjectDir, is not counted).
/** A project folder with an optional settings `github` block, and a fake git answering `remote`.
 * `manifestRemote` makes it a workspace parent whose child `acme-api` has that remote.
 * @param {string} name @param {unknown} github @param {string} remote @param {string} [manifestRemote] */
function formProject(name, github, remote, manifestRemote = "") {
  const dir = path.join(tmp, name);
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  if (manifestRemote) {
    const repos = [{ name: "acme-api", path: "acme-api", remote: manifestRemote }];
    writeFileSync(
      path.join(dir, ".xenomoon", "workspace.json"),
      JSON.stringify({ version: 1, repos }),
    );
    mkdirSync(path.join(dir, "acme-api"));
  }
  if (github !== undefined)
    writeFileSync(path.join(dir, ".xenomoon", "settings.json"), JSON.stringify({ github }));
  const bin = path.join(dir, "bin");
  mkdirSync(bin);
  const log = path.join(dir, "git.log");
  const git = `#!/bin/sh\necho "$*" >> '${log}'\n[ -n '${remote}' ] && echo '${remote}' || exit 1\n`;
  writeFileSync(path.join(bin, "git"), git);
  chmodSync(path.join(bin, "git"), 0o755);
  /** @param {string} cmd */
  const read = (cmd) => {
    const r = spawnSync("bash", ["-c", `. "$0"; commit_read "$1"`, PARSER, cmd], {
      encoding: "utf8",
      cwd: realpathSync(dir),
      env: { PATH: `${bin}:${process.env.PATH ?? ""}` },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  /** The hook's raw output line, started in the project folder. @param {string} cmd */
  const hook = (cmd) => {
    const mjs = path.join(path.dirname(PARSER), "commit-message.mjs");
    const r = spawnSync("node", [mjs, realpathSync(dir)], {
      encoding: "utf8",
      input: cmd,
      env: { PATH: `${bin}:${process.env.PATH ?? ""}` },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const gitCalls = () => {
    try {
      return readFileSync(log, "utf8")
        .split("\n")
        .filter((l) => l.includes(" remote "))
        .join("\n");
    } catch {
      return "";
    }
  };
  return { read, hook, gitCalls };
}
const GH = { user: "octo-cat", commitEmail: "dev@example.invalid" };
const ACME = "git@github.com:acme-co/acme-api.git";

test("issues in another repo: the hook reads (issue N) and refuses (#N)", () => {
  const p = formProject("form-words", { ...GH, issuesRepo: "acme-co/acme-issues" }, ACME);
  assert.equal(p.read('git commit -m "fix: x (issue 56)"'), "issue 56 1");
  assert.match(
    p.read('git commit -m "fix: x (#56)"'),
    /^unreadable 1 .*names issues as \(issue N\)/,
  );
  const call = `-C ${realpathSync(path.join(tmp, "form-words"))} remote get-url origin`;
  assert.equal(p.gitCalls(), `${call}\n${call}`);
});

test("issuesRepo equal to the code repo, or no block: the (#N) reading of today", () => {
  const same = formProject("form-same", { ...GH, issuesRepo: "ACME-CO/acme-api" }, ACME);
  assert.equal(same.read('git commit -m "fix: x (#56)"'), "issue 56 1");
  const none = formProject("form-none", undefined, ACME);
  assert.equal(none.read('git commit -m "fix: x (#56)"'), "issue 56 1");
  assert.equal(none.read('git commit -m "fix: x (issue 56)"'), "none 1");
  assert.equal(none.gitCalls(), "");
});

test("code repo unknown (git fails) with issuesRepo set: the words form", () => {
  const p = formProject("form-unknown", { ...GH, issuesRepo: "acme-co/acme-issues" }, "");
  assert.equal(p.read('git commit -m "fix: x (issue 56)"'), "issue 56 1");
});

test("a broken github block: unreadable naming the settings file, never the (#N) fallback", () => {
  const p = formProject("form-broken", { user: "octo-cat" }, ACME);
  const out = p.read('git commit -m "fix: x (#56)"');
  assert.match(out, /^unreadable 1 .*form-broken\/\.xenomoon\/settings\.json/);
  assert.equal(p.gitCalls(), "");
});

test("the form comes from the commit's folder: a workspace child reads (issue N), refuses (#N)", () => {
  const p = formProject("form-ws", { ...GH, issuesRepo: "acme-co/acme-issues" }, ACME, ACME);
  assert.equal(p.read('cd acme-api && git commit -m "x (issue 56)"'), "issue 56 1");
  assert.match(
    p.read('cd acme-api && git commit -m "x (#56)"'),
    /^unreadable 1 .*names issues as \(issue N\)/,
  );
});

test("a workspace whose issuesRepo is the child's remote in another case: (#N) is read", () => {
  const remote = "git@github.com:Acme-Co/ACME-API.git";
  const p = formProject("form-ws-case", { ...GH, issuesRepo: "acme-co/acme-api" }, ACME, remote);
  assert.equal(p.read('cd acme-api && git commit -m "x (#56)"'), "issue 56 1");
  assert.equal(p.read('cd acme-api && git commit -m "x (issue 56)"'), "none 1");
});

test("no github block: the hook's output is byte for byte the reading in hash form, no remote asked", () => {
  const p = formProject("form-bytes", undefined, ACME);
  for (const cmd of [
    'cd sub && git commit -m "x (issue 56)"',
    'cd sub && git commit -m "x (#56)"',
  ]) {
    const r = readCommit(cmd);
    const { state, commits, dirs, dir, dirWhy } = r;
    const ref = r.state === "issue" ? `(#${r.issue})` : "(#N)";
    const base = { state, commits, dirs, dir, dirWhy, issuesRepo: "", ref };
    const want = r.state === "issue" ? { ...base, issue: r.issue } : base;
    assert.equal(p.hook(cmd), `${JSON.stringify(want)}\n`, cmd);
  }
  assert.equal(p.gitCalls(), "");
});

test("#140: a reading without issuesRepo or without ref is refused; with both it is read", () => {
  const dirs = { commits: 1, dirs: [], dir: "", dirWhy: null };
  const noRef = JSON.stringify({ ...dirs, issuesRepo: "", state: "issue", issue: 75 });
  assert.equal(run("commit_read", MULTI, fakeNode("no-ref", `${noRef}\n`)), FALLBACK);
  const noRepo = JSON.stringify({ ...dirs, ref: "(#75)", state: "issue", issue: 75 });
  assert.equal(run("commit_read", MULTI, fakeNode("no-repo", `${noRepo}\n`)), FALLBACK);
  const full = { ...dirs, issuesRepo: ISSUES_REPO, ref: "(issue 75)", state: "issue", issue: 75 };
  const PATH = fakeNode("with-ref", `${JSON.stringify(full)}\n`);
  assert.equal(run("commit_read", MULTI, PATH), "issue 75 1");
  assert.equal(run("commit_ref", MULTI, PATH), "(issue 75)");
  assert.equal(run("commit_issues_repo", MULTI, PATH), ISSUES_REPO);
});

// #140: commit-label.sh in a project whose issues live in another repo. The gh stand-in logs its
// argv; the hook's cwd is the committing repo, so the folder is the reader's ("here").
/** Run commit-label.sh in `cwd` after `command`, with the gh stand-in logging to `log`.
 * @param {string} cwd @param {string} bin @param {string} log @param {string} command */
function runLabel(cwd, bin, log, command) {
  writeGh(bin, "/dev/null", `echo "$*" >> "${log}"`);
  const r = spawnSync("bash", [path.join(path.dirname(PARSER), "commit-label.sh")], {
    cwd,
    env: childEnv(bin),
    input: JSON.stringify({ tool_input: { command }, cwd }),
    encoding: "utf8",
  });
  assert.equal(r.status, 0, r.stderr);
  const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [];
  return { out: r.stdout, calls };
}

/** Run commit-label.sh after `command` in a fresh acme-api repo whose HEAD subject is `head`.
 * @param {string} label @param {string} head @param {string} command @param {string} [issuesRepo] */
function stamp(label, head, command, issuesRepo = ISSUES_REPO) {
  const dir = path.join(tmp, label);
  const bin = path.join(tmp, `${label}-bin`);
  mkdirSync(bin);
  acmeRepo(dir, head, childEnv(bin), issuesRepo);
  return runLabel(dir, bin, path.join(bin, "gh.log"), command);
}

/** Like stamp, from a workspace parent that is itself a repo (HEAD subject `parentHead`) holding the
 * settings; the commit is in its child acme-api (HEAD subject `childHead`).
 * @param {string} label @param {string} parentHead @param {string} childHead @param {string} command */
function stampFromParent(label, parentHead, childHead, command) {
  const ws = path.join(tmp, label);
  const bin = path.join(tmp, `${label}-bin`);
  mkdirSync(bin);
  const env = childEnv(bin);
  acmeRepo(ws, parentHead, env, ISSUES_REPO);
  const repos = [
    { name: "acme-api", path: "acme-api", remote: "git@github.com:acme-co/acme-api.git" },
  ];
  writeFileSync(
    path.join(ws, ".xenomoon", "workspace.json"),
    JSON.stringify({ version: 1, repos }),
  );
  acmeRepo(path.join(ws, "acme-api"), childHead, env);
  return runLabel(ws, bin, path.join(bin, "gh.log"), command);
}
const EDIT = "--add-label committed --add-label fixed-pending-deploy --remove-label needs-deploy";

test("commit-label #140: an (issue N) commit stamps the issue in the issues repo", { skip }, () => {
  const r = stamp("lbl-words", "fix (issue 5)", 'git commit -m "fix (issue 5)"');
  assert.deepEqual(r.calls, [`issue edit 5 -R ${ISSUES_REPO} ${EDIT}`]);
});

test(
  "commit-label #140: HEAD must carry the project's form; a (#N) HEAD is not stamped",
  { skip },
  () => {
    const r = stamp("lbl-head-hash", "fix (#5)", 'git commit -m "fix (issue 5)"');
    assert.deepEqual(r.calls, []);
  },
);

test("commit-label #140: no github block stamps with today's argv", { skip }, () => {
  const r = stamp("lbl-none", "fix (#5)", 'git commit -m "fix (#5)"', "");
  assert.deepEqual(r.calls, [`issue edit 5 ${EDIT}`]);
  // Twin: without a github block the (issue N) form is not a reference, so nothing is stamped.
  const words = stamp("lbl-none-words", "fix (issue 5)", 'git commit -m "fix (issue 5)"', "");
  assert.deepEqual(words.calls, []);
});

test(
  "commit-label #140: a folder the reader cannot follow is not stamped, and says so",
  { skip },
  () => {
    const r = stamp("lbl-unknown", "fix (#5)", `cd "$CHILD" && git commit -m "fix (#5)"`, "");
    assert.deepEqual(r.calls, [], "the hook's own repo is not stamped");
    assert.match(
      r.out,
      /labels for \(#5\) were NOT stamped — the folder this commit ran in could not be read/,
    );
  },
);

test(
  "commit-label #140: (#N) in a two-repo project is never stamped; its (issue N) twin is",
  { skip },
  () => {
    const wrong = stamp("lbl-both-hash", "fix (#5)", 'git commit -m "fix (#5)"');
    assert.deepEqual(wrong.calls, [], "the wrong form writes nothing, to any repo");
    assert.equal(wrong.out, "");
    const right = stamp("lbl-both-words", "fix (issue 5)", 'git commit -m "fix (issue 5)"');
    assert.deepEqual(right.calls, [`issue edit 5 -R ${ISSUES_REPO} ${EDIT}`]);
  },
);

test(
  "commit-label #140: from a workspace parent, cd <child> checks the child's HEAD",
  { skip },
  () => {
    const cmd = 'cd acme-api && git commit -m "fix (issue 5)"';
    const child = stampFromParent("lbl-ws-child", "unrelated", "fix (issue 5)", cmd);
    assert.deepEqual(child.calls, [`issue edit 5 -R ${ISSUES_REPO} ${EDIT}`]);
    // Twin: the parent's HEAD carries the reference, the child's does not -> nothing is stamped.
    const parent = stampFromParent("lbl-ws-parent", "fix (issue 5)", "unrelated", cmd);
    assert.deepEqual(parent.calls, []);
  },
);

test(
  "commit-label #140: an unreadable folder in a two-repo project names (issue N), stamps nothing",
  { skip },
  () => {
    const cmd = `cd "$CHILD" && git commit -m "fix (issue 5)"`;
    const r = stamp("lbl-unk-both", "fix (issue 5)", cmd);
    assert.deepEqual(r.calls, []);
    assert.match(
      r.out,
      /labels for \(issue 5\) were NOT stamped — the folder this commit ran in could not be read/,
    );
  },
);

test("#140 H3: the hook refuses a code-repo reference in any -m and passes the issues repo", () => {
  const p = formProject("form-words-body", { ...GH, issuesRepo: "acme-co/acme-issues" }, ACME);
  assert.match(p.read(`git commit -m "fix: x (issue 5)" -m "Closes #9"`), /^unreadable 1 .*"Closes #9".*write \(issue 9\)/); // prettier-ignore
  assert.equal(p.read(`git commit -m "fix: x (issue 5)" -m "Closes acme-co/acme-issues#5"`), "issue 5 1"); // prettier-ignore
});
