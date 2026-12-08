// shell-read.cmd.js (#138, absorbing #140's commit-message.js): the folder a command runs in, how
// many commits a command runs, redirections, and GitHub references outside a project's issues
// repo, all read from the one shell reader's commands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lexCommands } from "./shell-read.js";
import { countCommits, dropRedirections, folderAt, foreignIssueRefWhy } from "./shell-read.cmd.js";

// --- the folder a command runs in (#140, read through the one reader) ----------------------------

/** The folder of the first `git` command of `cmd` (folderAt). @param {string} cmd */
const where = (cmd) => {
  const cmds = lexCommands(cmd);
  const k = cmds.findIndex((c) => c.argv[0] === "git");
  assert.notEqual(k, -1, cmd);
  return folderAt(cmds, k);
};
/** @param {string} cmd @param {string} dir */
const runsIn = (cmd, dir) => {
  assert.deepEqual(where(cmd), { dir, why: null }, cmd);
};
/** @param {string} cmd */
const unknownDir = (cmd) => {
  const r = where(cmd);
  assert.equal(r.dir, null, cmd);
  assert.match(r.why ?? "", /\S/, cmd);
};

test("#140: a leading cd gives the folder; relative cds accumulate, an absolute one resets", () => {
  runsIn(`cd child && git push`, "child");
  runsIn(`cd child; git push`, "child");
  runsIn(`cd a && cd b && git push`, "a/b");
  runsIn(`cd /abs/child && git push`, "/abs/child");
  runsIn(`cd a && cd /abs && git push`, "/abs");
  runsIn(`cd "a b" && git push`, "a b");
  runsIn(`(cd child && git push)`, "child");
  runsIn(`git push`, "");
});

test("#140: a cd in a closed subshell, a substitution or after the command does not apply", () => {
  runsIn(`(cd elsewhere) && git push`, "");
  runsIn(`echo $(cd elsewhere) && git push`, "");
  runsIn("echo `cd elsewhere` && git push", "");
  runsIn(`git push && cd elsewhere`, "");
  runsIn(`cd a && (cd b) && git push`, "a");
});

test("#138: a cd inside a shell's -c string is a child shell; an eval's cd moves this shell", () => {
  runsIn(`sh -c 'cd elsewhere' && git push`, "");
  runsIn(`bash -c "cd x; cd y" ; git push`, "");
  runsIn(`eval cd there && git push`, "there");
});

test("#140: a cd the reader cannot follow makes the folder unknown, never the start", () => {
  for (const cmd of [
    `cd "$DIR" && git push`,
    `cd $(pwd) && git push`,
    "cd `pwd` && git push",
    `cd - && git push`,
    `cd && git push`,
    `cd ~/repo && git push`,
    `pushd child && git push`,
    `cd a && popd && git push`,
    `cd a || true; git push`,
    `cd x || git push`,
    `echo | cd a && git push`,
    `(true) || cd a; git push`,
    `cd a & git push`,
  ])
    unknownDir(cmd);
});

// --- how many commits a command runs -------------------------------------------------------------

test("#140: every commit counts, hidden or not; a quoted mention outside a shell string does not", () => {
  /** @type {[string, number][]} */
  const rows = [
    [`git commit -m x`, 1],
    [`git commit -m "a; git commit" && git status`, 1],
    [`echo "git commit"`, 0],
    [`git log --grep commit`, 0],
    [`sh -c 'git commit -m "x (#5)"'`, 1],
    [`sh -c 'git commit -m a; git commit -m b'`, 2],
    [`eval git commit -m x`, 1],
    [`(git commit -m "x (#5)")`, 1],
    [`echo $(git commit -m x)`, 1],
    [`git commit -m "$(git commit -m z)"`, 2],
    ["git commit -m \"`git commit -qm 'i (#9)'` (#5)\"", 2],
    [`git commit -m "$(printf 'x (#5)')"`, 1],
    [`echo $(git commit -m x) && git commit -m 'y (#5)'`, 2],
    [`git commit -m 'x (#5)' && (git commit -m y)`, 2],
    [`env git commit -m a && FOO=1 git commit -m b`, 2],
    [`git --attr-source HEAD commit -m x`, 1],
    [`git --frob commit -m x`, 1],
    [`bash <<EOF\ngit commit -m x\nEOF`, 1],
    [`cat > f <<EOF\ngit commit -m x\nEOF`, 0],
    [`git commit -m a & git commit -m b`, 2],
  ];
  for (const [cmd, n] of rows) {
    assert.equal(countCommits(cmd), n, cmd);
    assert.equal(countCommits(`cd a && ${cmd}`), n, `cd a && ${cmd}`);
    assert.equal(countCommits(`cd "$D" && ${cmd}`), n, `cd "$D" && ${cmd}`);
  }
});

// --- redirections --------------------------------------------------------------------------------

test("#140: output redirections and fd duplications drop; others cannot be read", () => {
  /** @param {string} cmd */
  const read = (cmd) => {
    const r = dropRedirections(lexCommands(cmd)[0]?.words ?? []);
    return r.why ?? r.words.map((w) => w.text).join(" ");
  };
  assert.equal(read(`git push 2>&1`), "git push");
  assert.equal(read(`git push >&2 origin`), "git push origin");
  assert.equal(read(`git push > out.log origin 2>> err.log`), "git push origin");
  assert.equal(read(`git push &> /dev/null`), "git push");
  assert.match(read(`git push < in`), /redirection < cannot be read/);
  assert.match(read(`git push <<< 'y'`), /redirection <<< cannot be read/);
  assert.match(read(`git push > "$F"`), /redirection > cannot be read/);
  assert.match(read(`git push <<EOF\nx\nEOF`), /redirection << cannot be read/);
  // a quoted or escaped digit before > is a word, not an fd prefix
  assert.equal(read(`echo '2'>&1`), "echo 2");
});

// --- GitHub references outside the issues repo (#140 H3, now asked by issuekit commit) -----------

const ISSUES = "acme-co/acme-issues";

test("H3: a message naming issues as (issue N) refuses any GitHub reference outside the issues repo", () => {
  assert.equal(
    foreignIssueRefWhy("fix: x (issue 5)", ISSUES),
    null,
    "twin: no code-repo reference",
  );
  for (const [label, text, shown, n] of [
    ["bare #N in the subject", "fix: x #9 (issue 5)", "#9", "9"],
    ["closing keyword in the body", "fix: x (issue 5)\n\nCloses #9", "Closes #9", "9"],
    ["fixes: with a colon", "fix: x (issue 5)\n\nfixes: #9", "fixes: #9", "9"],
    ["GH-N", "fix: x (issue 5)\n\nsee gh-9", "gh-9", "9"],
    ["another repo", "fix: x (issue 5)\n\nResolves acme-co/acme-api#9", "Resolves acme-co/acme-api#9", "9"], // prettier-ignore
    ["a (#N) beside (issue N)", "fix: x (#56) (issue 56)", "#56", "56"],
  ]) {
    const why = foreignIssueRefWhy(String(text), ISSUES) ?? "";
    assert.ok(why.includes(`"${shown}"`), `${label}: ${why}`);
    assert.ok(why.endsWith(`write (issue ${n})`), `${label}: ${why}`);
  }
  const own = "fix: x (issue 5)\n\nCloses acme-co/acme-issues#5";
  assert.equal(foreignIssueRefWhy(own, ISSUES), null, "the issues repo, qualified");
  assert.equal(foreignIssueRefWhy(own.replace(ISSUES, "ACME-CO/Acme-Issues"), ISSUES), null);
  assert.notEqual(foreignIssueRefWhy(own, ""), null, "issues repo unknown: a qualified one is refused"); // prettier-ignore
});

// [body text, refused?, what it reads as]: a reference counts only at GitHub's autolink boundaries.
/** @type {[string, boolean, string][]} */
const BOUNDARY = [
  ["colour #1234ff", false, "hex colour: digits run on into letters"],
  ["see https://example.invalid/page#3", false, "URL fragment: # after a letter"],
  ["written in C#7", false, "# after a letter"],
  ["since v1.2#3", false, "# after a digit"],
  ["# 5 things", false, "markdown heading: space after #"],
  ["step#2", false, "# inside a word"],
  ["after 0123456789abcdef0123456789abcdef01234567", false, "a 40-hex SHA"],
  ["Closes acme-co/acme-issues#5", false, "the issues repo, qualified"],
  ["#9", true, "bare #N at the start"],
  ["(#9)", true, "#N in parens"],
  ["Closes #9", true, "closing keyword"],
  ["see #9.", true, "#N before a full stop"],
  ["[#9]", true, "#N in brackets"],
  ["GH-9", true, "GH-N"],
  ["colour #123456", true, "all-digit hex colour: same text as an issue reference"],
  ["step #2", true, "space before #: GitHub links it"],
  ["acme-co/acme-api#5", true, "another repo, qualified"],
];

test("H3: a reference counts only at GitHub's autolink boundaries", () => {
  for (const [text, refused, what] of BOUNDARY) {
    const got = foreignIssueRefWhy(`fix: colour (issue 5)\n\n${text}`, ISSUES);
    assert.equal(got !== null, refused, `${what}: ${text} -> ${got}`);
  }
});

test("#138 a $( … ) or backtick word: the commit counts once, a folder read from it is unknown", () => {
  assert.equal(countCommits("git -C $(pwd) commit -m x"), 1);
  assert.equal(countCommits("git -C `pwd` commit -m x"), 1);
  assert.equal(countCommits("echo $(git commit -m a)"), 1);
  assert.equal(countCommits("git commit -m `git commit -m b`"), 2);
  for (const c of ["cd $(pwd) && git commit -m x", "cd `pwd` && git commit -m x"]) {
    const cmds = lexCommands(c);
    const at = folderAt(cmds, cmds.length - 1);
    assert.equal(at.dir, null, c);
    assert.match(String(at.why), /uses a shell expansion/, c);
  }
});
