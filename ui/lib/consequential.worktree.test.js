// The git-worktree-add match tables — split from consequential.test.js to keep it under the file cap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCommand } from "./consequential.read.js";
import { WORKTREE_ADD_DENY } from "./consequential.js";

test("worktreeAddIn: a hand-typed `git worktree add` matches in every spelling", () => {
  for (const cmd of [
    "git worktree add ../w",
    "rtk git worktree add -b x ../w origin/main",
    "git -C ../repo worktree add ../w b",
    "git -c core.x=1 worktree add ../w b",
    "git --git-dir=/r/.git --work-tree=/r worktree add ../w b",
    "git --git-dir /r/.git worktree add ../w b",
    "git\t worktree   add\t../w",
    "cd x && git worktree add ../w b",
    "false || git worktree add ../w b",
    "cd x; git worktree add ../w b",
    "echo y | git worktree add ../w b",
    "x=$(git worktree add ../w b)",
    "(git worktree add ../w b)",
    "FOO=1 git worktree add ../w b",
    "env FOO=1 git worktree add ../w b",
    "/usr/bin/git worktree add ../w b",
    // wrappers that run a command given as words (#125 fix round 1)
    'sh -c "git worktree add ../w b"',
    "bash -lc 'git worktree add ../w b'",
    "zsh -c 'cd x && git worktree add ../w b'",
    "bash -c \"sh -c 'git worktree add ../w b'\"",
    "command git worktree add ../w b",
    "\\git worktree add ../w b",
    "echo ../w | xargs git worktree add",
    "echo ../w | xargs -n 1 -I {} git worktree add {} b",
    'eval "git worktree add ../w b"',
    "sudo -u me git worktree add ../w b",
    "timeout 5 git worktree add ../w b",
    "bash <<EOF\ngit worktree add ../w b\nEOF",
    'echo "$(git worktree add -b x ../w)"',
    'echo "`git worktree add ../w b`"',
    'echo "x $(echo "$(git worktree add ../w)")"',
    "cat <<E\n$(git worktree add ../w)\nE",
    "cat <<-E\n\tl `git worktree add ../w`\n\tE",
    'sh -c "echo \\"\\$(git worktree add w)\\""',
  ])
    assert.equal(readCommand(cmd).worktreeAdd, true, cmd);
});

test("worktreeAddIn: other worktree verbs and lookalikes do not match", () => {
  for (const cmd of [
    "git worktree list",
    "git worktree remove ../w",
    "git worktree prune",
    "git worktree move ../w ../v",
    "git worktree lock ../w",
    "git worktree unlock ../w",
    "git worktree repair",
    "issuekit worktree 12",
    "issuekit worktree 12 --branch b",
    'echo "git worktree add"',
    "git log --grep worktree",
    // data, not a command (#125 fix round 1)
    'grep "git worktree add" notes.md',
    'echo "x; git worktree add ../w"',
    "cat > f.md <<'EOF'\ngit worktree add ../w b\nEOF",
    "tee f.md <<EOF\nrun: git worktree add ../w b\nEOF",
    "echo '$(git worktree add ../w b)'",
    "echo '\"$(git worktree add ../w b)\"'",
    "cat <<'E'\n$(git worktree add ../w)\nE",
    'cat <<"E"\n`git worktree add ../w`\nE',
    "cat <<\\E\n$(git worktree add ../w)\nE",
    'echo "\\$(git worktree add ../w b)"',
    '# echo "$(git worktree add ../w b)"',
    "bash -c 'git worktree list'",
    "command -v git",
  ])
    assert.equal(readCommand(cmd).worktreeAdd, false, cmd);
});

// #128: the reader hardened against a comment in a substitution, a deep nesting and a partly
// quoted heredoc delimiter (bash and zsh probed 2026-12-09: each runs as asserted here).
test("#128 a `)` inside a `#` comment does not close a substitution: the command after it runs", () => {
  assert.equal(readCommand('echo "$( # )\ngit worktree add ../w\n)"').worktreeAdd, true);
});

test("#128 a partly quoted or escaped heredoc delimiter makes the body literal", () => {
  for (const cmd of [
    "cat <<E''\n$(git worktree add ../w)\nE",
    "cat <<E\\OF\n$(git worktree add ../w)\nEOF",
    'cat <<"E"F\n`git worktree add ../w`\nEF',
  ])
    assert.equal(readCommand(cmd).worktreeAdd, false, cmd);
});

test("#128 the commands after a partly quoted heredoc body are still read", () => {
  for (const cmd of [
    "cat <<E''\nx\nE\ngit worktree add ../w",
    'cat <<E\\OF\nx\nEOF\necho "$(git worktree add ../w)"',
  ])
    assert.equal(readCommand(cmd).worktreeAdd, true, cmd);
});

/** `n` double-quoted substitutions, one inside the other, around a worktree add. @param {number} n */
const deep = (n) => 'echo "$('.repeat(n) + "git worktree add ../w" + ')"'.repeat(n);

test("#128 below the depth budget a deep substitution is read in full (no silent cut-off at 8)", () => {
  assert.equal(readCommand(deep(150)).worktreeAdd, true);
});

test("the refusal names the Proof way, issuekit worktree <N> --at <sha>, which the guard lets through (#215)", () => {
  assert.ok(WORKTREE_ADD_DENY.includes("`issuekit worktree <N> --at <sha>`"));
  assert.equal(
    readCommand("cd /r/alpha-app && issuekit worktree 7 --at abc123").worktreeAdd,
    false,
  );
});
