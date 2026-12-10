// #128 fix round: a backslash-newline in a heredoc delimiter word is a line continuation (bash
// 3.2.57 and zsh 5.9, probed): it is removed and quotes nothing, also inside double quotes. A
// delimiter the reader cannot match as the shell does is refused (unreadable), never guessed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lexCommands, readShell, ShellTooDeep } from "./shell-read.js";
import { readCommand } from "./consequential.read.js";

test("heredoc continuation: `<<EO\\⏎F` and `<<-EO\\⏎F` end at EOF, unquoted; the push after it runs", () => {
  for (const cmd of [
    "cat <<EO\\\nF\nignored\nEOF\ngit push origin main\n",
    "cat <<-EO\\\nF\n\tignored\n\tEOF\ngit push origin main\n",
  ]) {
    assert.equal(readCommand(cmd).push, true, cmd);
    const word = lexCommands(cmd)[0]?.words[2];
    assert.deepEqual([word?.text, word?.quoted], ["EOF", false], cmd);
  }
  // The substitution pass reads the same delimiter: the body expands, so its `$( … )` runs.
  assert.equal(readCommand("cat <<EO\\\nF\n$(git push origin main)\nEOF\n").push, true);
});

test('heredoc continuation in double quotes: `<<"EO\\⏎F"` ends at EOF with a literal body', () => {
  const cmd = 'cat <<"EO\\\nF"\n$(git push x y)\nEOF\ngit push origin main\n';
  const word = lexCommands(cmd)[0]?.words[2];
  assert.deepEqual([word?.text, word?.quoted], ["EOF", true]);
  assert.deepEqual(readShell(cmd).subst, []);
  assert.equal(readCommand(cmd).push, true);
});

test("heredoc delimiter with an unquoted $ or backtick is refused, as the gates refuse depth", () => {
  for (const cmd of [
    "cat <<$(echo EOF)\nx\n$(echo EOF)\ngit push origin main\n",
    "cat <<`echo E`\nx\n`echo E`\ngit push origin main\n",
  ]) {
    assert.equal(readShell(cmd).unreadable, true, cmd);
    assert.throws(() => readCommand(cmd), ShellTooDeep, cmd);
  }
});

test("heredoc plain forms read as before: `'EO\\⏎F'` matches no line, as in the shell", () => {
  assert.equal(readCommand("cat <<EOF\nx\nEOF\ngit push origin main").push, true);
  assert.equal(readCommand("cat <<'EOF'\ngit push\nEOF").push, false);
  assert.equal(readCommand('cat <<"E O"\ngit push\nE O\necho ok').push, false);
  assert.equal(readCommand("cat <<'EO\\\nF'\nx\nEOF\ngit push origin main\n").push, false);
});

// #128 round 2: a `<<` inside arithmetic is a shift, never a heredoc (bash 3.2.57, zsh 5.9).
test("arithmetic shift with a $ operand reads: `$(( ))`, `(( ))`, `for (( ))`, `$[ ]`", () => {
  for (const cmd of [
    "n=3; echo $((1 << $n))",
    "n=3; ((x = 1 << $n)); echo $x",
    "for ((i=1<<$n; i<9; i++)); do echo $i; done",
    "echo $[1 << $n]",
    'echo "$((1 << $n))"',
  ]) {
    assert.equal(readShell(cmd).unreadable, false, cmd);
    assert.equal(readCommand(cmd).push, false, cmd);
  }
});

test("a substitution inside arithmetic still runs: its push is reported", () => {
  for (const cmd of [
    "echo $((1 << $(git push origin main)))",
    'echo "$((1 << $(git push origin main)))"',
    "if ((1 << $(git push origin main))); then :; fi",
    "echo $[1 << `git push origin main`]",
  ])
    assert.equal(readCommand(cmd).push, true, cmd);
});

test("`$((` or `((` that is a nested subshell still reads its heredoc, as both shells do", () => {
  assert.equal(readCommand("echo $((cat <<X\ngit push x y\nX\n) )\n").push, false);
  assert.equal(readCommand("((cat)<<X\ngit push x y\nX\n)\ngit push origin main").push, true);
  assert.equal(readShell("echo $( (cat) <<$n\nx\n)").unreadable, true);
  assert.equal(readShell("let y=1<<$n").unreadable, true);
});

test("a bare `((` that is no arithmetic and holds a `<<` is refused: bash and zsh differ", () => {
  assert.equal(readShell("((cat <<X\ngit push x y\nX\n) )\n").unreadable, true);
});

// #128 round 3: arithmetic is found by lexical context; quoted and commented `((` is literal text.
test('a `((` in double quotes or a comment is literal: `echo "((cat <<EOF) )"` reads, no push', () => {
  for (const cmd of ['echo "((cat <<EOF) )"', "echo ok # ((cat <<EOF) )"]) {
    assert.equal(readShell(cmd).unreadable, false, cmd);
    assert.equal(readCommand(cmd).push, false, cmd);
  }
});

test("a `((` in single quotes is literal: the push after it is reported", () => {
  assert.equal(readShell("echo '((' ; git push origin main").unreadable, false);
  assert.equal(readCommand("echo '((cat <<EOF) )' ; git push origin main").push, true);
});

test("arithmetic in double quotes is still live: its shift reads, its substitution runs", () => {
  assert.equal(readShell('echo "$((1 << $n))"').unreadable, false);
  assert.equal(readCommand('echo "x ((y)) $((1 << $(git push origin main)))"').push, true);
});
