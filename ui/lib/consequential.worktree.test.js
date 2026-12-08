// The git-worktree-add match tables — split from consequential.test.js to keep it under the file cap.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCommand } from "./consequential.read.js";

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
