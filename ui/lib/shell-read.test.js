// The one shell reader (#138): `lexSegments` splits a command into segments of shell-unquoted
// words; quoted text is never a segment, the string of `sh -c` / `eval` is read, and a heredoc body
// is read only when the shell it feeds reads its commands from stdin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { lexCommands, lexSegments } from "./shell-read.js";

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
