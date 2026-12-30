// The one shell reader (#138): `lexSegments` splits a command into segments of shell-unquoted
// words; quoted text is never a segment, the string of `sh -c` / `eval` is read, and a heredoc body
// is read only when the shell it feeds reads its commands from stdin.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  READ_DEPTH,
  ShellTooDeep,
  lexCommands,
  lexSegments,
  readShell,
  stripRunWords,
} from "./shell-read.js";

/** @param {[string, string[][]][]} rows */
const check = (rows) => {
  for (const [cmd, want] of rows) assert.deepEqual(lexSegments(cmd), want, cmd);
};

// ── quoted text is no segment ────────────────────────────────────────────────

test("quoted text: a `;` or `&&` inside quotes does not split the command", () => {
  check([
    ['git commit -m "fix; git push later"', [["git", "commit", "-m", "fix; git push later"]]],
    [
      'issuekit commit 5 -m "a && git commit b"',
      [["issuekit", "commit", "5", "-m", "a && git commit b"]],
    ],
    ["git commit -m 'x | git push'", [["git", "commit", "-m", "x | git push"]]],
  ]);
});

test("quoted text: a shell command inside the quotes of a non-shell is data, not read", () => {
  check([
    [`echo "bash -c 'git push'"`, [["echo", "bash -c 'git push'"]]],
    [`echo 'eval git push'`, [["echo", "eval git push"]]],
  ]);
});

// ── the string of `-c` and `eval` is read ───────────────────────────────────

test("-c: the string of sh, bash, zsh and dash is read as commands", () => {
  check(
    ["sh", "bash", "zsh", "dash"].map((sh) => [
      `${sh} -c "git commit -m x"`,
      [
        [sh, "-c", "git commit -m x"],
        ["git", "commit", "-m", "x"],
      ],
    ]),
  );
});

test("-c: a wrapper before the shell does not hide the string", () => {
  check([
    [
      "rtk bash -c 'git push origin b'",
      [
        ["rtk", "bash", "-c", "git push origin b"],
        ["git", "push", "origin", "b"],
      ],
    ],
  ]);
});

test("full-gate: the gate's words are read as the command it runs (#337)", () => {
  assert.deepEqual(stripRunWords(["full-gate", "git", "status"]), ["git", "status"]);
  assert.deepEqual(stripRunWords(["full-gate"]), stripRunWords(["nohup"]), "alone, as nohup");
  // A path form may be a project's own program: only the bare word is the wrapper.
  for (const own of [["plugin/bin/full-gate", "git", "status"], ["./full-gate", "run"], ["node", "./full-gate.js", "x"]]) {
    assert.deepEqual(stripRunWords(own), own, own.join(" "));
  } // prettier-ignore
  check([
    [
      "full-gate bash -c 'git push origin b'",
      [
        ["full-gate", "bash", "-c", "git push origin b"],
        ["git", "push", "origin", "b"],
      ],
    ],
  ]);
});

test("eval: its words are read as commands", () => {
  check([
    [
      'eval "git push"',
      [
        ["eval", "git push"],
        ["git", "push"],
      ],
    ],
  ]);
});

test("-c: a shell string nested in a shell string is read to the bottom", () => {
  check([
    [
      `bash -o pipefail -c "sh -c 'git push'"`,
      [
        ["bash", "-o", "pipefail", "-c", "sh -c 'git push'"],
        ["sh", "-c", "git push"],
        ["git", "push"],
      ],
    ],
  ]);
});

test("-c: wrapper options, env words and a `-ec` cluster are skipped; the string's `;` splits", () => {
  check([
    [
      "sudo -u x env A=1 bash -ec 'echo; git push'",
      [
        ["sudo", "-u", "x", "env", "A=1", "bash", "-ec", "echo; git push"],
        ["echo"],
        ["git", "push"],
      ],
    ],
  ]);
});

// ── a heredoc is a command only for a shell that reads stdin ────────────────

test("heredoc: opened for a shell that reads stdin (bare, or -s)", () => {
  check([
    ["bash <<EOF\ngit push\nEOF", [["bash"], ["git", "push"]]],
    [
      "bash -s a <<EOF\ngit push\nEOF",
      [
        ["bash", "-s", "a"],
        ["git", "push"],
      ],
    ],
  ]);
});

test("heredoc: not opened when the shell runs -c or a script file (stdin is data)", () => {
  check([
    [
      "bash -c 'echo ok' <<'EOF'\ngit push origin main\nEOF",
      [
        ["bash", "-c", "echo ok"],
        ["echo", "ok"],
      ],
    ],
    ["bash s.sh <<EOF\ngit push\nEOF", [["bash", "s.sh"]]],
  ]);
});

test("heredoc: not opened for a command that is not a shell", () => {
  check([["cat <<EOF\ngit push\nEOF", [["cat"]]]]);
});

test("double quotes: quotes inside a $( … ) or backtick substitution do not end the outer run (#138 item 3)", () => {
  check([
    [
      'issuekit commit 5 -m "$(printf "%s" "fix; git commit later")"',
      [["issuekit", "commit", "5", "-m", '$(printf "%s" "fix; git commit later")']],
    ],
    ['echo "`printf "a; b"`"', [["echo", '`printf "a; b"`']]],
  ]);
});

test("lexCommands #138/#140: one pass keeps each word's provenance, the separators and the child shells", () => {
  const cmds = lexCommands(
    `cd "a b" && git push $(echo x) 2>&1 || sh -c 'git commit' ; eval git log`,
  );
  const pick = cmds.map((c) => [c.argv.join(" "), c.sep, c.before, c.grouped, c.via]);
  assert.deepEqual(pick, [
    ["cd a b", "&&", "", false, ""],
    ["echo x", "", "", true, "subst"],
    ["git push $(echo x)", "||", "&&", false, ""],
    ["sh -c git commit", ";", "||", false, ""],
    ["git commit", "", "", true, "c"],
    ["eval git log", "", ";", false, ""],
    ["git log", "", "", false, "eval"],
  ]);
  const push = cmds[2]?.words ?? [];
  assert.deepEqual(push.map((w) => [w.text, w.expand, !!w.subst]), [["git", false, false], ["push", false, false], ["$(echo x)", true, true], ["2>&1", false, false]]); // prettier-ignore
  const quoted = cmds[0]?.words[1];
  assert.deepEqual([quoted?.text, quoted?.quoted, quoted?.expand], ["a b", true, false]);
  assert.equal(lexCommands(`echo "$HOME"`)[0]?.words[1]?.expand, true);
  assert.equal(lexCommands(`echo '$HOME'`)[0]?.words[1]?.expand, false);
  assert.equal(lexCommands(`echo "open`)[0]?.words[1]?.unclosed, true);
});

test("#138 a $( … ) or backtick in the middle of a command is a word of it; its commands come first, in a child shell", () => {
  /** @param {string} c */
  const read = (c) => lexCommands(c).map((x) => [x.argv.join(" "), x.via, x.grouped]);
  assert.deepEqual(read("git -C $(pwd) commit -m 'fix: x (#138)'"), [
    ["pwd", "subst", true],
    ["git -C $(pwd) commit -m fix: x (#138)", "", false],
  ]);
  assert.deepEqual(read("git -C `pwd` push origin"), [
    ["pwd", "subst", true],
    ["git -C $(pwd) push origin", "", false],
  ]);
  assert.deepEqual(read("env A=1 `true` git push origin main"), [
    ["true", "subst", true],
    ["env A=1 $(true) git push origin main", "", false],
  ]);
  assert.deepEqual(read("echo a$(git log -1)b c"), [
    ["git log -1", "subst", true],
    ["echo a$(git log -1)b c", "", false],
  ]);
  const word = lexCommands('git -C "$(pwd)" push')[0]?.words[2];
  assert.deepEqual([word?.text, word?.expand, !!word?.subst, !!word?.held], ["$(pwd)", true, false, true]); // prettier-ignore
  assert.equal(lexCommands("echo `open")[1]?.words[1]?.unclosed, true);
});

// ── #128: comments in a substitution, the depth budget, the delimiter word ──

test("#128 closeParen: a `)` in a `#` comment inside $( … ) closes nothing; `a#b` is no comment", () => {
  assert.deepEqual(readShell('echo "$( # )\ngit push\n)"').subst, [["git", "push"]]);
  assert.deepEqual(readShell('echo "$(echo a#b)" ; git log').subst, [["echo", "a#b"]]);
});

test("#128 heredoc delimiter: the whole word is dequoted; any quoted part keeps the body literal", () => {
  for (const [op, delim] of [
    ["E''", "E"],
    ["E\\OF", "EOF"],
    ['"E"F', "EF"],
    ["'E'\"F\"", "EF"],
  ]) {
    const cmds = lexCommands(`cat <<${op}\nbody\n${delim}\ngit push`);
    assert.deepEqual(
      cmds.map((c) => c.argv),
      [["cat"], ["git", "push"]],
      op,
    );
    const word = cmds[0]?.words[2];
    assert.deepEqual([word?.text, word?.quoted, word?.operand], [delim, true, true], op);
  }
  assert.equal(lexCommands("cat <<EOF\nx\nEOF")[0]?.words[2]?.quoted, false);
});

test("#128 heredoc fed to a shell: a partly quoted delimiter ends the body at its dequoted word", () => {
  check([["bash <<E''\ngit push\nE\necho done", [["bash"], ["git", "push"], ["echo", "done"]]]]);
});

/** `n` substitutions written one inside the other. @param {number} n @param {boolean} dq */
const nest = (n, dq) =>
  dq
    ? 'echo "$('.repeat(n) + "git push" + ')"'.repeat(n)
    : "echo " + "$(echo ".repeat(n) + "git push" + ")".repeat(n);

test("#128 depth budget: below it the read is whole; past it the command is unreadable, nothing read", () => {
  const below = readShell(nest(150, true));
  assert.equal(below.unreadable, false);
  assert.ok(below.subst.some((s) => s.join(" ") === "git push"));
  const unreadable = { segs: [], subst: [], scripts: [], comments: [], literalDollars: false, bare: false, unreadable: true }; // prettier-ignore
  for (const n of [READ_DEPTH + 50, 10000]) {
    assert.deepEqual(readShell(nest(n, true)), unreadable, `dq ${n}`);
    assert.deepEqual(readShell(nest(n, false)), unreadable, `unquoted ${n}`);
  }
});

test("#128 depth budget: lexCommands past it throws ShellTooDeep, never a RangeError", () => {
  assert.equal(lexCommands(nest(150, false)).at(-1)?.argv[0], "echo");
  assert.throws(() => lexCommands(nest(10000, false)), ShellTooDeep);
});

test("#128 depth budget: a text that is both a payload and a body is read once (work grows with nesting, not 2^n)", () => {
  const r = readShell('echo "$(eval '.repeat(20) + "git push" + ')"'.repeat(20));
  assert.equal(r.unreadable, false);
  assert.ok(r.subst.some((s) => s.join(" ") === "git push"));
  assert.ok(r.subst.length < 2000, `${r.subst.length} segments`);
});
