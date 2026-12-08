// issuekit commit in a project whose issues live in another repo (#140): the subject names the
// issue in the project's form, the folder must be the CODE repo, the labels land on the ISSUES
// repo. End to end with a fake `gh` on PATH that logs its argv; git runs in a temp repo.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { commitMessage, cmdCommit } from "./issuekit-commit.js";
import { deleteOnMergeLine } from "./issuekit-cleanup.js";
import { readCommit } from "../../lib/commit-message.js";
import { asProjectServer, startedOn } from "../core/gh-identity-test-support.js";

after(asProjectServer(undefined)); // puts back this run's marker; each settings write below sets it (#140)

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), "issuekit.js");
const CODE = "acme-co/acme-api";
const ISSUES = "acme-co/acme-issues";
const FAKE_GH = `#!/bin/sh
printf '%s\\n' "$*" >> "$FAKE_GH_LOG"
case "$1 $2" in
  "repo view") echo ${CODE} ;;
  "label list") echo '[]' ;;
  "issue view") exit 1 ;;
  "api repos/${CODE}") echo true ;;
esac
exit 0
`;

/** A temp project: a git repo with origin = the code repo, its settings' `github` block
 * (`issuesRepo` when given), a fake gh in bin/. @param {string | null} issuesRepo */
function project(issuesRepo) {
  const root = mkdtempSync(path.join(tmpdir(), "ik-two-"));
  const repo = path.join(root, "repo");
  const bin = path.join(root, "bin");
  mkdirSync(path.join(repo, ".xenomoon"), { recursive: true });
  mkdirSync(bin);
  mkdirSync(path.join(root, "home"));
  writeFileSync(path.join(bin, "gh"), FAKE_GH, { mode: 0o755 });
  const github = { user: "acme-bot", commitEmail: "dev@example.invalid", ...(issuesRepo ? { issuesRepo } : {}) }; // prettier-ignore
  writeFileSync(path.join(repo, ".xenomoon", "settings.json"), JSON.stringify({ github }));
  startedOn(path.join(repo, ".xenomoon", "settings.json")); // the server as started on it (#140)
  const env = {
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    XENOMOON_GH_IDENTITY: "acme-bot", // the project server installed the block user (#140)
    HOME: path.join(root, "home"),
    GIT_CONFIG_NOSYSTEM: "1",
    FAKE_GH_LOG: path.join(root, "gh.log"),
  };
  const git = (/** @type {string[]} */ ...args) => {
    const r = spawnSync("git", args, { cwd: repo, env, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  git("config", "user.name", "Dev");
  git("config", "user.email", "dev@example.invalid");
  git("remote", "add", "origin", `https://github.com/${CODE}.git`);
  const log = () => (existsSync(env.FAKE_GH_LOG) ? readFileSync(env.FAKE_GH_LOG, "utf8") : "");
  return {
    root,
    repo,
    env,
    git,
    log,
    done: () => {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** @param {ReturnType<typeof project>} p @param {string[]} args */
const issuekit = (p, args) =>
  spawnSync(process.execPath, [CLI, ...args], { cwd: p.repo, env: p.env, encoding: "utf8" });

test("words form: the subject gets (issue N) once; a subject that has it is kept", () => {
  assert.equal(commitMessage("fix: a thing\n\nbody", "56", "words"), "fix: a thing (issue 56)\n\nbody"); // prettier-ignore
  assert.equal(commitMessage("fix: a thing (issue 56)", "56", "words"), "fix: a thing (issue 56)");
  assert.throws(() => commitMessage("fix: (issue 9)", "56", "words"), /cites \(issue 9\) but you asked to commit issue 56/); // prettier-ignore
});

/** The reader's own reason for a `words`-form message, given as the one -m git gets.
 * @param {string} message */
const readerWhy = (message) => {
  const r = readCommit(`git commit -m '${message}'`, { form: "words", issuesRepo: ISSUES });
  return r.state === "unreadable" ? r.why : "";
};

test("words form: a typed (#N) subject is refused with the reader's reason, not tagged twice", () => {
  const why = readerWhy("fix: a thing (#56) (issue 56)\n\nbody");
  assert.match(why, /"#56".*write \(issue 56\)$/);
  assert.throws(
    () => commitMessage("fix: a thing (#56)\n\nbody", "56", "words", ISSUES),
    (/** @type {Error} */ e) => e.message.endsWith(why),
  );
  assert.equal(commitMessage("fix: a thing (#56)", "56", "hash"), "fix: a thing (#56)");
});

test("words form: a bare #9 in the subject is refused with the reader's reason; (issue 5) commits", () => {
  const why = readerWhy("fix: see #9 (issue 5)");
  assert.match(why, /"#9".*write \(issue 9\)$/);
  assert.throws(
    () => commitMessage("fix: see #9", "5", "words", ISSUES),
    (/** @type {Error} */ e) => e.message.endsWith(why),
  );
  assert.equal(commitMessage("fix: see (issue 5)", "5", "words", ISSUES), "fix: see (issue 5)");
});

/** Stage a file and run `issuekit commit 5 -m <subject> -m … ` in `p`: exit status, output, the
 * commits in the repo and the gh writes logged. @param {ReturnType<typeof project>} p
 * @param {string} message @param {string} file */
function commitRun(p, message, file) {
  writeFileSync(path.join(p.repo, file), `${file}\n`);
  p.git("add", file);
  const r = issuekit(p, ["commit", "5", "-m", message, "--force", "--reason", "test run"]);
  const writes = p.log().split("\n").filter((l) => /^issue (edit|comment) /.test(l)); // prettier-ignore
  return { r, commits: Number(p.git("rev-list", "--all", "--count")), writes };
}

for (const [name, refused, commits] of /** @type {const} */ ([
  ["a closing keyword in the body", "fix: x\n\nCloses #9", "fix: x\n\nCloses (issue 9)"],
  ["another repo in the body", "fix: x\n\nsee acme-co/acme-api#5", "fix: x\n\nsee acme-co/acme-issues#5"], // prettier-ignore
]))
  test(`words form, end to end: ${name} is refused before any commit; its twin commits`, () => {
    const p = project(ISSUES);
    try {
      const no = commitRun(p, refused, "a.txt");
      assert.notEqual(no.r.status, 0);
      assert.ok(no.r.stderr.includes(readerWhy(`${refused.replace("\n", " (issue 5)\n")}`)), no.r.stderr); // prettier-ignore
      assert.deepEqual([no.commits, no.writes], [0, []]);
      const yes = commitRun(p, commits, "a.txt");
      assert.equal(yes.r.status, 0, yes.r.stderr + yes.r.stdout);
      assert.equal(yes.commits, 1);
      assert.equal(p.git("log", "-1", "--pretty=%B"), commits.replace("\n", " (issue 5)\n"));
    } finally {
      p.done();
    }
  });

test("hash form, end to end: Closes #9 in the body commits exactly as before", () => {
  const p = project(null);
  try {
    const { r, commits } = commitRun(p, "fix: x\n\nCloses #9", "a.txt");
    assert.equal(r.status, 0, r.stderr + r.stdout);
    assert.equal(commits, 1);
    assert.equal(p.git("log", "-1", "--pretty=%B"), "fix: x (#5)\n\nCloses #9");
  } finally {
    p.done();
  }
});

/** Run cmdCommit in-process from `dir` with the folder lookup answering `here`. A number that is
 * not one stops it right after the repo guard. @param {string} dir @param {string} here */
function guard(dir, here) {
  const before = process.cwd();
  process.chdir(dir);
  try {
    cmdCommit("x", { m: "fix" }, { folderRepo: () => ({ repo: here, err: "" }), env: {} });
  } finally {
    process.chdir(before);
  }
}

test("two repos: the code repo's folder passes the guard; the issues repo's or another is refused", () => {
  const p = project(ISSUES);
  try {
    writeFileSync(path.join(p.repo, ".issuekit.json"), JSON.stringify({ repo: CODE }));
    assert.throws(() => {
      guard(p.repo, CODE);
    }, /needs an issue number/);
    for (const here of [ISSUES, "acme-co/other"])
      assert.throws(
        () => {
          guard(p.repo, here);
        },
        new RegExp(`checkout of ${here}, but this project's code repo is ${CODE} \\(its issues live in ${ISSUES}\\)\\. Refusing to commit`), // prettier-ignore
      );
  } finally {
    p.done();
  }
});

for (const [form, issuesRepo, ref, labelled] of /** @type {const} */ ([
  ["words", ISSUES, "(issue 56)", ISSUES],
  ["hash", null, "(#56)", CODE],
])) {
  test(`end to end, ${form} form: exit 0, HEAD carries ${ref} once, the labels land on ${labelled}`, () => {
    const p = project(issuesRepo);
    try {
      writeFileSync(path.join(p.repo, "a.txt"), "a\n");
      p.git("add", "a.txt");
      const r = issuekit(p, ["commit", "56", "-m", "fix: a thing", "--force", "--reason", "test run"]); // prettier-ignore
      assert.equal(r.status, 0, r.stderr + r.stdout);
      const subject = p.git("log", "-1", "--pretty=%s");
      assert.equal(subject, `fix: a thing ${ref}`);
      const log = p.log();
      assert.match(log, new RegExp(`^issue edit 56 -R ${labelled} --add-label committed`, "m"));
      assert.match(log, new RegExp(`^issue comment 56 -R ${labelled} --body`, "m"));
      assert.doesNotMatch(log, /^auth switch/m);
    } finally {
      p.done();
    }
  });
}

test("init in two repos: .issuekit.json names the code repo; the labels go to the issues repo", () => {
  const p = project(ISSUES);
  try {
    const r = issuekit(p, ["init"]);
    assert.equal(r.status, 0, r.stderr + r.stdout);
    /** @type {unknown} */
    const cfg = JSON.parse(readFileSync(path.join(p.repo, ".issuekit.json"), "utf8"));
    assert.deepEqual(cfg, { repo: CODE });
    assert.match(p.log(), new RegExp(`^label create \\S+ -R ${ISSUES} `, "m"));
    assert.doesNotMatch(p.log(), new RegExp(`-R ${CODE}`));
  } finally {
    p.done();
  }
});

test("cleanup in two repos: delete_branch_on_merge is read on the code repo", () => {
  const p = project(ISSUES);
  const before = { cwd: process.cwd(), path: process.env.PATH, log: process.env.FAKE_GH_LOG };
  try {
    process.chdir(p.repo);
    process.env.PATH = p.env.PATH;
    process.env.FAKE_GH_LOG = p.env.FAKE_GH_LOG;
    assert.match(deleteOnMergeLine({}), new RegExp(`on for ${CODE}`));
  } finally {
    process.chdir(before.cwd);
    process.env.PATH = before.path;
    if (before.log === undefined) delete process.env.FAKE_GH_LOG;
    p.done();
  }
});
