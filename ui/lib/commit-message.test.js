// commit-message.js (#5): quote-aware reading of a git commit command.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCommit } from "./commit-message.js";

/** @param {string} cmd @param {number} issue @param {number} [commits] */
const isIssue = (cmd, issue, commits = 1) => {
  assert.deepEqual(readCommit(cmd), {
    commits,
    dirs: [],
    dir: "",
    dirWhy: null,
    state: "issue",
    issue,
  });
};
/** @param {string} cmd @param {RegExp} why */
const isUnreadable = (cmd, why) => {
  const r = readCommit(cmd);
  assert.equal(r.state, "unreadable", JSON.stringify(r));
  assert.match(r.state === "unreadable" ? r.why : "", why);
};

test("a semicolon inside the quoted message does not split the command", () => {
  isIssue(`git commit -m "a; b (#7)"`, 7);
});

test("two top-level commits count 2, the first one is read", () => {
  isIssue(`git commit -m "x (#1)" ; git commit -m "y (#2)"`, 1, 2);
  assert.equal(readCommit(`git commit -m x && rtk git commit -m y || git commit -m z`).commits, 3);
});

test("'git commit' inside a message is not a second commit", () => {
  isIssue(`git commit -m "fix: run git commit twice (#4)"`, 4);
});

test("another command's text never supplies the issue", () => {
  assert.deepEqual(readCommit(`echo "(#1)" && git commit -m "x"`), {
    commits: 1,
    dirs: [],
    dir: "",
    dirWhy: null,
    state: "none",
  });
});

test("multi-line double-quoted -m: the subject is line 1", () => {
  isIssue(`git commit -m "flow: thing (#75)\n\nbody cites (#9)"`, 75);
  assert.equal(readCommit(`git commit -m "subject\n(#75) in body"`).state, "none");
});

test("(#N) only in a second -m is not read", () => {
  assert.deepEqual(readCommit(`git commit -m "subject" -m "body (#9)"`), {
    commits: 1,
    dirs: [],
    dir: "",
    dirWhy: null,
    state: "none",
  });
});

test("double-quote escapes decode", () => {
  isIssue(`git commit -m "say \\"hi\\" (#5)"`, 5);
});

test("adjacent quoted pieces form one word", () => {
  isIssue(`git commit -m 'part '"two (#6)"`, 6);
});

test("rtk wrapper and a quoted -C path are a commit", () => {
  assert.deepEqual(readCommit(`rtk git -C "a b" commit -m 'x (#3)'`), {
    commits: 1,
    dirs: ["a b"],
    dir: "a b",
    dirWhy: null,
    state: "issue",
    issue: 3,
  });
  isIssue(`git -c user.name=x commit -m 'x (#3)'`, 3);
});

test("message option spellings: -mX, --message X, --message=X, -am", () => {
  isIssue(`git commit -m'x (#11)'`, 11);
  isIssue(`git commit --message 'x (#12)'`, 12);
  isIssue(`git commit --message='x (#13)'`, 13);
  isIssue(`git commit -am "x (#14)" --no-verify -- path`, 14);
});

test("unreadable: $ or backtick expansion, including $(cat <<EOF) and $'...'", () => {
  isUnreadable(`git commit -m "$(cat <<'EOF'\nx (#1)\nEOF\n)"`, /expansion/);
  isUnreadable("git commit -m `cat f`", /expansion/);
  isUnreadable(`git commit -m $'x (#1)'`, /expansion/);
  isIssue(`git commit -m 'cost $5 (#8)'`, 8);
});

test("unreadable: unclosed quote", () => {
  isUnreadable(`git commit -m "x (#1)`, /unclosed/);
});

test("unreadable: no -m, or -F / --file", () => {
  isUnreadable(`git commit`, /no -m/);
  isUnreadable(`git commit -F msg.txt`, /-F/);
  isUnreadable(`git commit --file=msg.txt`, /--file/);
});

test("unreadable: options off the allowlist", () => {
  isUnreadable(`git commit --fixup=HEAD -m 'x (#7)'`, /--fixup/);
  isUnreadable(`git commit -C HEAD -m 'x (#7)'`, /-C/);
  isUnreadable(`git commit -e -m 'x (#7)'`, /-e/);
});

test("not a commit: commits 0, state none", () => {
  assert.deepEqual(readCommit(`git status && echo "git commit -m 'x (#1)'"`), {
    commits: 0,
    dirs: [],
    dir: "",
    dirWhy: null,
    state: "none",
  });
});

test("issue forms: trailing (#N), semicolons in the subject, no reference", () => {
  isIssue(
    `git commit -m "fix(worker): bound fetch; heartbeat stops at terminal frame (#289)"`,
    289,
  );
  isIssue(`git commit -m "fix: something (#123)"`, 123);
  isIssue(`git commit -m "fix: a; b; c (#7)"`, 7);
  assert.deepEqual(readCommit(`git commit -m "fix: no reference here"`), {
    commits: 1,
    dirs: [],
    dir: "",
    dirWhy: null,
    state: "none",
  });
  assert.equal(readCommit(`git commit -m "fix: see #5 and (#x)"`).state, "none");
});

test("a newline inside the quoted -m is not a separator: subject on line 1, body ignored", () => {
  isIssue(`git commit -m "fix: x (#75)\n\nbody line"`, 75);
});

test("a $(cat <<'EOF') heredoc message is unreadable, never guessed", () => {
  isUnreadable(`git commit -m "$(cat <<'EOF'\nfix: x (#75)\nEOF\n)"`, /expansion/);
});

test("--squash=HEAD and --fixup=HEAD are unreadable even with a (#N) message", () => {
  isUnreadable(`git commit --squash=HEAD -m 'x (#7)'`, /--squash/);
  isUnreadable(`git commit --fixup=HEAD -m 'note (#7)'`, /--fixup/);
});

test("first -m is the subject: (#N) there is read, only in a later -m is not", () => {
  isIssue(`git commit -m "fix: s (#9)" -m "body"`, 9);
  assert.deepEqual(readCommit(`git commit -m "fix: s" -m "body (#9)"`), {
    commits: 1,
    dirs: [],
    dir: "",
    dirWhy: null,
    state: "none",
  });
});

test("a non-commit before or after the commit does not change the reading", () => {
  assert.deepEqual(readCommit(`echo "(#1)" && git commit -m "fix: none"`), {
    commits: 1,
    dirs: [],
    dir: "",
    dirWhy: null,
    state: "none",
  });
  isIssue(`git add . && git commit -m "fix: x (#10)" && git push`, 10);
});

test("-am and a trailing -- pathspec still read the message", () => {
  isIssue(`git commit -am "fix: x (#12)"`, 12);
  isIssue(`git commit -m 'x (#3)' -- src/a.js`, 3);
});

test("a lone & outside quotes separates: a backgrounded commit is read, two joined by & count 2", () => {
  isIssue(`sleep 1 & git commit -m "x (#4)"`, 4);
  isIssue(`git commit -m "x (#4)" &`, 4);
  isIssue(`git commit -m "a (#1)" & git commit -m "b (#2)"`, 1, 2);
  isIssue(`git commit -m "a (#1)" && git commit -m "b (#2)"`, 1, 2);
  isIssue(`git commit -m "a & b (#7)"`, 7);
  isIssue(`git commit -m "a (#1)" |& git commit -m "b (#2)"`, 1, 2);
});

test("a & inside a redirection is not a separator: 2>&1, >&2, &>, &>>; after \\> it is", () => {
  // The -m sits after the redirection: a split there would leave `git commit` with no -m.
  isIssue(`git commit -m "x (#4)" 2>&1`, 4);
  isIssue(`git commit 2>&1 -m "x (#4)"`, 4);
  isIssue(`git commit >&2 -m "x (#4)"`, 4);
  isIssue(`git commit &> /dev/null -m "x (#4)"`, 4);
  isIssue(`git commit &>> log -m "x (#4)"`, 4);
  isIssue(`echo \\>& git commit -m "x (#4)"`, 4);
});

test("a bare heredoc body line 'git commit' counts as a commit; -F - is unreadable", () => {
  const r = readCommit(`git commit -F - <<EOF\ngit commit\nEOF`);
  assert.equal(r.commits, 2);
  assert.equal(r.state, "unreadable");
});

// Fix round 1 (Codex review of #5): F1 hidden commits, F2 redirections, F3 -C dirs, F4 cleanup.

test("F1: a commit behind env, an assignment, sudo or xargs is counted and unreadable", () => {
  const r = readCommit(
    `git commit -m 'first (#5)' && env git commit --allow-empty -m 'second (#9)'`,
  );
  assert.equal(r.commits, 2);
  isUnreadable(`git commit -m 'a (#5)' && env git commit -m 'b (#9)'`, /behind `env`/);
  for (const pre of ["FOO=1", "sudo", "command", "exec", "nice", "time", "xargs", "{"])
    isUnreadable(`${pre} git commit -m 'x (#5)'`, new RegExp(`behind`));
  isUnreadable(`git --no-pager commit -m 'x (#5)'`, /behind `git`/);
});

test("F1: a commit in sh -c, a subshell or a substitution is counted and unreadable", () => {
  for (const cmd of [
    `git commit -m 'a (#5)'; bash -c "git commit -m 'b (#9)'"`,
    `git commit -m 'a (#5)'; ( git commit -m 'b (#9)' )`,
    `git commit -m 'a (#5)'; echo "$(git commit -m 'b (#9)')"`,
  ]) {
    assert.equal(readCommit(cmd).commits, 2, cmd);
    isUnreadable(cmd, /subshell|shell string/);
  }
  assert.equal(readCommit(`git log --grep commit`).commits, 0);
});

test("F2: a redirection's file never becomes the -m; other redirections are unreadable", () => {
  isIssue(`git commit > '-mdecoy (#5)' -m 'actual (#9)'`, 9);
  isIssue(`git commit 2> err.log -m 'x (#9)' >> out.log`, 9);
  isUnreadable(`git commit < '-mdecoy (#5)' -m 'actual (#9)'`, /redirection </);
  isUnreadable(`git commit -m 'x (#9)' <<< 'y'`, /redirection <<</);
  isUnreadable(`git commit > "$F" -m 'x (#9)'`, /redirection >/);
});

test("F3: dirs are the -C values between git and commit, never message text", () => {
  assert.deepEqual(readCommit(`git -C a -c x=y -C 'b c' commit -m 'x (#5)'`).dirs, ["a", "b c"]);
  assert.deepEqual(readCommit(`git commit -m 'fix (#5)\n-C /green-repo'`), {
    commits: 1,
    dirs: [],
    dir: "",
    dirWhy: null,
    state: "issue",
    issue: 5,
  });
});

test("F4: the subject is the first non-blank line git records; # and cleanup config are unreadable", () => {
  isIssue(`git commit -m '\n\nfix (#5)\nbody (#9)'`, 5);
  isIssue(`git commit -m '' -m 'fix (#5)'`, 5);
  isUnreadable(`git commit -m '  # fix (#5)'`, /starts with #/);
  isUnreadable(`git -c commit.cleanup=strip commit -m 'fix (#5)'`, /commit.cleanup/);
  isUnreadable(`git -c core.commentChar=f commit -m 'fix (#5)'`, /core.commentChar/);
});

test("a quoted or escaped digit before > is a word, not an fd prefix (fix round 2)", () => {
  // bash: `'2'>&1` is the -m value `2` then `>&1`; the (#5) is in the second paragraph.
  assert.equal(readCommit(`git commit -m '2'>&1 --message='x (#5)'`).state, "none");
  assert.equal(readCommit(`git commit -m \\2>&1 --message='x (#5)'`).state, "none");
  isIssue(`git commit -m 'x (#5)' 2>&1`, 5);
});

test("only space, tab and CR make a line blank, as git stripspace (fix round 2)", () => {
  isIssue(`git commit -m " \t\r" -m "x (#5)"`, 5);
  for (const c of ["\u00a0", "\v", "\f", "\u2003"])
    assert.equal(readCommit(`git commit -m "${c}" -m "x (#5)"`).state, "none", JSON.stringify(c));
});

test("each git commit inside a shell string counts (fix round 2)", () => {
  const r = readCommit(`sh -c 'git commit -m "x (#5)"; git commit --allow-empty -m "y (#9)"'`);
  assert.equal(r.commits, 2);
  assert.equal(r.state, "unreadable");
  assert.equal(readCommit(`sh -c 'git commit -m "x (#5)"'`).commits, 1);
});

test("a commit inside the message's $(…) or backticks counts (Codex Q1)", () => {
  const sub = `git commit --allow-empty -m "$(git commit --allow-empty -qm 'inner (#9)'; printf 'outer (#5)')"`;
  assert.equal(readCommit(sub).commits, 2);
  assert.equal(readCommit("git commit -m \"`git commit -qm 'i (#9)'` (#5)\"").commits, 2);
  assert.equal(readCommit(`git commit -m "$(printf 'x (#5)')"`).commits, 1);
});

// --- #140: the folder a commit runs in, after the command's own cd ------------------------------

/** @param {string} cmd */
const where = (cmd) => {
  const r = readCommit(cmd);
  return { dir: r.dir, dirWhy: r.dirWhy };
};
/** @param {string} cmd @param {string} dir */
const runsIn = (cmd, dir) => {
  assert.deepEqual(where(cmd), { dir, dirWhy: null }, cmd);
};
/** @param {string} cmd */
const unknownDir = (cmd) => {
  const r = where(cmd);
  assert.equal(r.dir, null, cmd);
  assert.match(r.dirWhy ?? "", /\S/, cmd);
};

test("#140: a leading cd gives the commit's folder; relative cds and -C accumulate", () => {
  runsIn(`cd child && git commit -m 'x (#5)'`, "child");
  runsIn(`cd child; git commit -m 'x (#5)'`, "child");
  runsIn(`cd a && cd b && git commit -m 'x (#5)'`, "a/b");
  runsIn(`cd /abs/child && git commit -m 'x (#5)'`, "/abs/child");
  runsIn(`cd a && cd /abs && git commit -m 'x (#5)'`, "/abs");
  runsIn(`cd "a b" && git -C sub commit -m 'x (#5)'`, "a b/sub");
  runsIn(`cd child && git -C /abs commit -m 'x (#5)'`, "/abs");
  runsIn(`(cd child && git commit -m 'x (#5)')`, "child");
  runsIn(`git -C a -C b commit -m 'x (#5)'`, "a/b");
  runsIn(`git commit -m 'x (#5)'`, "");
});

test("#140: a cd in a closed subshell, a substitution or after the commit does not apply", () => {
  runsIn(`(cd elsewhere) && git commit -m 'x (#5)'`, "");
  runsIn(`echo $(cd elsewhere) && git commit -m 'x (#5)'`, "");
  runsIn(`git commit -m 'x (#5)' && cd elsewhere`, "");
  runsIn(`cd a && (cd b) && git commit -m 'x (#5)'`, "a");
});

test("#140: a cd the reader cannot follow makes the folder unknown, never the start", () => {
  for (const cmd of [
    `cd "$DIR" && git commit -m 'x (#5)'`,
    `cd $(pwd) && git commit -m 'x (#5)'`,
    `cd - && git commit -m 'x (#5)'`,
    `cd && git commit -m 'x (#5)'`,
    `cd ~/repo && git commit -m 'x (#5)'`,
    `pushd child && git commit -m 'x (#5)'`,
    `cd a && popd && git commit -m 'x (#5)'`,
    `cd a || true; git commit -m 'x (#5)'`,
    `echo | cd a && git commit -m 'x (#5)'`,
    `(true) || cd a; git commit -m 'x (#5)'`,
  ])
    unknownDir(cmd);
  // The issue is still read: the folder is a separate answer.
  assert.equal(readCommit(`cd "$DIR" && git commit -m 'x (#5)'`).state, "issue");
});

test("#140: a cd in front does not change how many commits a hidden form counts", () => {
  /** @type {[string, number][]} */
  const rows = [
    [`sh -c 'git commit -m "x (#5)"'`, 1],
    [`(git commit -m "x (#5)")`, 1],
    [`echo $(git commit -m x)`, 1],
    [`git commit -m "$(git commit -m z)"`, 2],
    [`sh -c 'git commit -m a; git commit -m b'`, 2],
    [`echo $(git commit -m x) && git commit -m 'y (#5)'`, 2],
    [`git commit -m 'x (#5)' && (git commit -m y)`, 2],
  ];
  for (const [hidden, commits] of rows) {
    assert.equal(readCommit(hidden).commits, commits, hidden);
    assert.equal(readCommit(`cd a && ${hidden}`).commits, commits, `cd a && ${hidden}`);
    assert.equal(readCommit(`cd "$D" && ${hidden}`).commits, commits, `cd "$D" && ${hidden}`);
  }
});
