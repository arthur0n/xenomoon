// readCommand (#138): every consequential fact answered from ONE read of the command. Tested only
// through `readCommand`, so these survive the removal of the string wrappers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { gitMutates, readCommand, readHookFacts } from "./consequential.read.js";

/** Every fact false/null. @type {import("./consequential.read.js").CommandFacts} */
const NONE = {
  push: false,
  pushTarget: null,
  merge: false,
  frameworkMerge: false,
  deps: false,
  spend: false,
  branchCreate: false,
  rawIssueWrite: null,
  worktreeAdd: false,
};

/** The no-fact baseline with some facts set.
 * @param {Partial<import("./consequential.read.js").CommandFacts>} over */
const facts = (over) => ({ ...NONE, ...over });

const PY_CALL =
  "python3 <<'EOF'\nimport requests\nrequests.post('https://api.openai.com/v1/x')\nEOF";

test("quoted text is an argument, never a command: no fact is read from it", () => {
  for (const cmd of [
    'issuekit commit 5 -m "fix; git push later"',
    'issuekit commit 5 -m "x; gh pr merge 3"',
    'issuekit commit 5 -m "x; npm i left-pad"',
    'issuekit commit 5 -m "x; git checkout -b y"',
    'echo "a && git push"',
  ])
    assert.deepEqual(readCommand(cmd), NONE, cmd);
});

test("a real push is read, and the routine shape names its branch", () => {
  for (const { cmd, pushTarget } of [
    { cmd: "git push origin main", pushTarget: "main" },
    { cmd: "rtk git -C /x push origin b", pushTarget: "b" },
  ])
    assert.deepEqual(readCommand(cmd), facts({ push: true, pushTarget }), cmd);
});

test("a push inside a chain or a shell string is a push, but names no target", () => {
  for (const cmd of ["git commit -m x && git push origin fix/a", 'sh -c "git push origin main"'])
    assert.deepEqual(readCommand(cmd), facts({ push: true }), cmd);
});

test("a metered host handed to a runner is spend", () => {
  assert.deepEqual(readCommand('curl "https://api.openai.com/v1/x"'), facts({ spend: true }));
});

test("a runner fed a quoted heredoc script that calls a metered host is spend", () => {
  assert.deepEqual(readCommand(PY_CALL), facts({ spend: true }));
});

test("#170 F1: a runner heredoc inside a single-quoted multi-line eval payload is spend", () => {
  const cmd = `eval 'python3 <<\\EOF\nimport requests\nrequests.post("https://api.openai.com/v1/x")\nEOF'`;
  assert.deepEqual(readCommand(cmd), facts({ spend: true }));
});

test("a metered host written as DATA is not spend: a non-runner heredoc, an unmetered import", () => {
  for (const cmd of [
    "cat <<'EOF'\nhttps://api.openai.com/v1/x\nEOF",
    "python3 <<'EOF'\nimport openai\nEOF", // spend keys on hostnames, not module names
  ])
    assert.deepEqual(readCommand(cmd), NONE, cmd);
});

test("changing dependencies is read", () => {
  assert.deepEqual(readCommand("npm i left-pad"), facts({ deps: true }));
});

test("creating a branch is read", () => {
  assert.deepEqual(readCommand("git checkout -b x"), facts({ branchCreate: true }));
});

test("merging a PR is read", () => {
  assert.deepEqual(readCommand("gh pr merge 3"), facts({ merge: true }));
});

test("the routine push target is fail-closed: any other shape is a push with no target", () => {
  for (const cmd of [
    "git push --force origin main",
    "git push origin main:prod",
    'git push "origin" main',
    "git push origin main;",
  ])
    assert.deepEqual(readCommand(cmd), facts({ push: true }), cmd);
});

test("one command can carry several facts at once", () => {
  assert.deepEqual(
    readCommand("npm i left-pad && git checkout -b x && git push origin x"),
    facts({ deps: true, branchCreate: true, push: true }),
  );
});

test("the context is optional: a bare call and an empty context agree", () => {
  for (const cmd of ["git push origin main", "gh pr merge 3", "npm i x"])
    assert.deepEqual(readCommand(cmd), readCommand(cmd, {}), cmd);
});

test("gitMutates: a mutating git segment, read words; read verbs and data stay open", () => {
  for (const seg of [
    ["git", "commit", "-m", "x"],
    ["rtk", "git", "-C", "repo", "reset", "--hard"],
    ["git", "worktree", "remove", "w"],
    ["git", "branch", "-D", "x"],
    ["git", "branch", "--set-upstream-to=origin/x"],
  ])
    assert.equal(gitMutates(seg), true, seg.join(" "));
  for (const seg of [
    ["git", "status"],
    ["git", "-C", "commit", "log"],
    ["git", "worktree", "list"],
    ["git", "branch", "-a", "-v"],
    ["git", "push", "origin", "main"],
    ["git", "add", "a", "b"],
    ["echo", "git", "commit"],
  ])
    assert.equal(gitMutates(seg), false, seg.join(" "));
});

test("readHookFacts: commit and mutate are read from segments and the substitutions that run", () => {
  const yes = { commit: true, gitMutate: true };
  const no = { commit: false, gitMutate: false };
  const mutate = { commit: false, gitMutate: true };
  for (const [cmd, want] of /** @type {[string, typeof no][]} */ ([
    ["git -c a=b commit -m x", yes],
    ['sh -c "git commit -m x"', yes],
    ["echo $(git commit -m x)", yes],
    ["echo `git commit -m x`", yes],
    ["rtk git -C repo push", mutate],
    ['eval "git reset --hard"', mutate],
    ['echo "git commit && git push"', no],
    ['issuekit commit 5 -m "fix; git push later"', no],
    ["git status && git log", no],
  ]))
    assert.deepEqual(readHookFacts(cmd), want, cmd);
});

test("readCommand: a push or merge inside a double-quoted $( … ) runs, so it is read (#138 item 1)", () => {
  assert.equal(readCommand('printf "%s" "$(git push origin main)"').push, true);
  assert.equal(readCommand('printf "%s" "$(gh pr merge 1)"').merge, true);
  assert.equal(readCommand('printf "%s" "$(npm i left-pad)"').deps, true);
});

test("readHookFacts: a substitution inside a shell payload (heredoc, -c after an option) runs (#138 item 2)", () => {
  const yes = { commit: true, gitMutate: true };
  assert.deepEqual(readHookFacts("bash <<'EOF'\necho \"$(git commit -m fix)\"\nEOF"), yes);
  assert.deepEqual(readHookFacts(`bash -c -e 'echo "$(git commit -m fix)"'`), yes);
  assert.deepEqual(readHookFacts(`sh -c 'bash -c "echo \\"\\$(git commit -m x)\\""'`), yes);
});

test("readHookFacts: a quoted substitution's own quotes keep its `;` inside it (#138 item 3)", () => {
  const no = { commit: false, gitMutate: false };
  assert.deepEqual(
    readHookFacts('issuekit commit 5 -m "$(printf "%s" "fix; git commit later")"'),
    no,
  );
});

test("#138 (Codex P1): git's global options are read by gitOptionKind; an unknown one hides nothing", () => {
  const yes = { commit: true, gitMutate: true };
  const mutate = { commit: false, gitMutate: true };
  for (const [cmd, want] of /** @type {[string, typeof yes][]} */ ([
    ["git --attr-source HEAD commit -m x", yes],
    ["git --attr-source=HEAD commit -m x", yes],
    ["git --attr-source HEAD push origin main", mutate],
    ["git --frob x commit -m x", yes],
    ["git --frob commit -m x", yes],
    ["git --frob x push", mutate],
  ]))
    assert.deepEqual(readHookFacts(cmd), want, cmd);
  assert.equal(readCommand("git --attr-source HEAD push origin main").push, true);
  assert.equal(readCommand("git --frob x push").push, true);
  assert.equal(readCommand("git --attr-source HEAD status").push, false);
});

test("#138 a $( … ) or backtick in the middle of a git command keeps the command whole", () => {
  for (const c of [
    "git -C $(pwd) commit -m 'fix: x (#138)'",
    'git -C "$(pwd)" commit -m x',
    "git -C `pwd` commit -m x",
    "git -c user.name=`whoami` commit -m x",
  ])
    assert.deepEqual(readHookFacts(c), { commit: true, gitMutate: true }, c);
  for (const c of ["git -C $(pwd) push origin main", 'git -C "$(pwd)" push', "git -C `pwd` push"]) {
    assert.deepEqual(readHookFacts(c), { commit: false, gitMutate: true }, c);
    assert.equal(readCommand(c).push, true, c);
  }
  assert.equal(readCommand("env A=1 `true` git push origin main").push, true);
  assert.equal(readHookFacts("git -C `pwd` merge x").gitMutate, true);
  // The substitution's own commands still run and are read.
  assert.equal(readCommand("echo a$(git push origin)b").push, true);
});
