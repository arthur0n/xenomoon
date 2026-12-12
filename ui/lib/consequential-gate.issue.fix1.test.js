// Raw issue writes (#114), fix round 1: redirections anywhere in a command (C1), `gh api` options
// parsed once so an option VALUE is never read as a method (C2), the hook's own load of the
// classifier when the other matchers are blind, and its refusal when the classifier itself is gone
// (C3), GraphQL reads that name a mutation (C4), and the read forms of listed verbs (C5).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { rawIssueWriteDeny } from "./consequential.js";
import { readCommand } from "./consequential.read.js";

/** The raw issue write the reader finds, or null. @param {string} cmd */
const rawWrite = (cmd) => readCommand(cmd).rawIssueWrite;
import { parseJSON } from "./json.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GATE = path.join(HERE, "..", "..", "plugin", "hooks", "consequential-gate.mjs");

/** @param {string[]} cmds @returns {string[]} the commands the matcher misses */
const missed = (cmds) => cmds.filter((c) => rawWrite(c) === null);
/** @param {string[]} cmds @returns {string[]} the commands the matcher refuses */
const caught = (cmds) => cmds.filter((c) => rawWrite(c) !== null);

// ── C1: redirections ─────────────────────────────────────────────────────────

test("C1: a write is caught with redirections before, between and after its words", () => {
  assert.equal(rawWrite("< /dev/null gh issue close 3"), "gh issue close");
  assert.deepEqual(
    missed([
      "</dev/null gh issue close 3",
      "> out gh issue close 3",
      ">out gh issue close 3",
      ">> log gh issue close 3",
      "2> err gh issue close 3",
      "2>&1 gh issue close 3",
      "&> log gh issue close 3",
      "&>> log gh issue close 3",
      ">| out gh issue close 3",
      "<> f gh issue close 3",
      "<&0 gh issue close 3",
      "<<< 'x' gh issue close 3",
      "rtk < /dev/null gh issue close 3",
      "gh < /dev/null issue close 3",
      "gh issue 2>/dev/null close 3",
      "gh issue > 'a b' close 3",
      "gh -R o/r 2>&1 issue close 3",
      "gh issue close 3 > out 2>&1",
      "gh api 2>/dev/null repos/o/r/issues/3/comments -f body=x",
      "a && < /dev/null gh issue close 3",
    ]),
    [],
  );
});

test("C1: reads with the same redirections still pass", () => {
  assert.deepEqual(
    caught([
      "< /dev/null gh issue view 3",
      "2>&1 gh issue list",
      "gh issue 2>/dev/null view 3",
      "> out gh api repos/o/r/issues/3",
      "&> log gh issue status",
      "<<< 'gh issue close 3' cat",
      "gh issue view 3 > 'gh issue close 3'",
    ]),
    [],
  );
});

// ── C2: `gh api` options parsed once ─────────────────────────────────────────

test("C2: an option VALUE that looks like a method or a path does not hide a write", () => {
  assert.equal(
    rawWrite("gh api repos/o/r/issues/3 -X PATCH -f state=closed --template '-XGET'"),
    "gh api PATCH repos/o/r/issues/3",
  );
  assert.deepEqual(
    missed([
      "gh api repos/o/r/issues/3 -X PATCH --jq '-XGET'",
      "gh api repos/o/r/issues/3 -X PATCH -q '-X GET'",
      "gh api repos/o/r/issues/3 -X PATCH -H 'X: -XGET'",
      "gh api repos/o/r/issues/3 -X PATCH --header=-XGET",
      "gh api repos/o/r/issues/3 -X PATCH -t '--method=GET'",
      "gh api repos/o/r/issues/3/comments -f body=-XGET",
      "gh api repos/o/r/issues/3/comments -f body='--method GET'",
      "gh api repos/o/r/issues/3/comments -F body=-X -F x=GET",
      "gh api -H repos/o/r/pulls/1 repos/o/r/issues/3/comments -f body=x",
      "gh api --jq repos/o/r/pulls/1 repos/o/r/issues/3 -X PATCH",
      "gh api --cache 1h repos/o/r/issues/3 -X DELETE",
      "gh api -p x repos/o/r/issues/3/lock -X PUT",
      "gh api -iXPOST repos/o/r/issues/3/comments",
      "gh api repos/o/r/issues/3 -X PATCH -X GET",
      "gh api repos/o/r/issues/3 -X GET -X PATCH",
      "gh api -X PATCH -- repos/o/r/issues/3",
    ]),
    [],
  );
});

test("C2: reads stay reads when values look like write flags", () => {
  assert.deepEqual(
    caught([
      "gh api repos/o/r/issues/3 --jq '-XPOST'",
      "gh api repos/o/r/issues/3 -H 'X: -XPATCH'",
      "gh api repos/o/r/issues/3 --template '-f body=x'",
      "gh api -X GET repos/o/r/issues -f q=-XPOST",
      "gh api --hostname repos/o/r/issues/3 repos/o/r/pulls/1 -f body=x",
      "gh api -H repos/o/r/issues/3 repos/o/r/pulls/1 -X POST",
    ]),
    [],
  );
});

// ── C4: GraphQL reads that name a mutation ───────────────────────────────────

test("C4: a GraphQL read is not refused, even when it names a mutation", () => {
  assert.deepEqual(
    caught([
      "gh api graphql -f 'query=query { addComment: viewer { login } }'",
      "gh api graphql -f 'query={ addComment: viewer { login } }'",
      "gh api graphql -f 'query=query { search(query: \"addComment closeIssue\", type: ISSUE, first: 1) { issueCount } }'",
      "gh api graphql -f 'query=query { viewer { login } } # mutation { addComment }'",
      "gh api graphql -f 'query=query Q($x: String = \"mutation { addComment }\") { viewer { login } }'",
      "gh api graphql -f 'query=query { viewer { addComment: login } }'",
      "gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'",
      "gh api graphql -f 'query=mutation { x: mergePullRequest(input: {body: \"addComment\"}) { y } }'",
      "gh api graphql -f 'query=mutation { addComment: mergePullRequest(input: {}) { x } }'",
      "gh api graphql -F query=@addComment.graphql",
      "gh api graphql -f q='mutation { addComment(input: {}) { x } }'",
    ]),
    [],
  );
});

test("C4: a GraphQL mutation is refused, after a query, behind an alias, around comments and strings", () => {
  const cases = /** @type {[string, string][]} */ ([
    [
      "gh api graphql -f 'query=query { viewer { login } } mutation { addComment(input: {}) { x } }'",
      "addComment",
    ],
    ["gh api graphql -f 'query=mutation { x: addComment(input: {}) { y } }'", "addComment"],
    [
      "gh api graphql -f 'query=mutation M($i: AddCommentInput!) { addComment(input: $i) { x } }'",
      "addComment",
    ],
    [
      "gh api graphql -f 'query=# addComment: viewer\nmutation {\n # note\n closeIssue(input: {}) { x } }'",
      "closeIssue",
    ],
    [
      "gh api graphql -f 'query=mutation { a: updateIssue(input: {body: \"query { }\"}) { x } }'",
      "updateIssue",
    ],
    [
      "gh api graphql -f 'query=mutation { ...F } fragment F on Mutation { deleteIssue(input: {}) { x } }'",
      "deleteIssue",
    ],
    ["gh api graphql --raw-field='query=mutation{lockLockable(input:{}){x}}'", "lockLockable"],
  ]);
  for (const [cmd, field] of cases) assert.equal(rawWrite(cmd), `gh api graphql ${field}`, cmd);
});

// ── C5: read forms of listed verbs ───────────────────────────────────────────

test("C5: `develop --list` and help requests are reads", () => {
  assert.deepEqual(
    caught([
      "gh issue develop 3 --list",
      "gh issue develop 3 -l",
      "gh issue develop --list 3",
      "gh issue develop --list --repo o/r 3",
      "gh issue close --help",
      "gh issue close 3 --help",
      "gh issue comment -h",
      "gh issue --help",
      "gh help issue close",
      "gh issue -R o/r edit --help",
      "gh api --help",
      "gh api repos/o/r/issues/3/comments -f body=x --help",
    ]),
    [],
  );
});

test("C5: a value that reads `--help`/`--list` is still a write", () => {
  assert.deepEqual(
    missed([
      "gh issue comment 3 --body '--help'",
      "gh issue comment 3 -b -h",
      "gh issue close 3 --comment --help",
      "gh issue develop 3 --name --list",
      "gh issue develop 3 -n -l",
      "gh issue edit 3 -- --help",
      "gh api repos/o/r/issues/3/comments -f body=--help",
      "gh api repos/o/r/issues/3/comments -H --help -f body=x",
      "gh api repos/o/r/issues/3 -X PATCH -H -h",
    ]),
    [],
  );
});

// ── C3: the hook's degraded paths ────────────────────────────────────────────

const roots = /** @type {string[]} */ ([]);
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** A copy of the hook in a fresh framework layout with NO project-policy.mjs and NO
 * consequential.js beside it, so the other matchers cannot load; `withClassifier` copies
 * consequential.issue.js and its sibling into `<root>/ui/lib`. @param {boolean} withClassifier */
function blindInstall(withClassifier) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "xm-blind-gate-")));
  roots.push(root);
  mkdirSync(path.join(root, "plugin", "hooks"), { recursive: true });
  copyFileSync(GATE, path.join(root, "plugin", "hooks", "consequential-gate.mjs"));
  if (withClassifier) {
    mkdirSync(path.join(root, "ui", "lib"), { recursive: true });
    for (const f of ["consequential.issue.js", "shell-read.js", "shell-read.scan.js"])
      copyFileSync(path.join(HERE, f), path.join(root, "ui", "lib", f));
  }
  return root;
}

/** Run a hook copy. @param {string} root @param {string} command */
function runHook(root, command) {
  const input = JSON.stringify({ tool_input: { command }, cwd: root });
  const gate = path.join(root, "plugin", "hooks", "consequential-gate.mjs");
  const r = spawnSync("node", [gate], { input, encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout === "") return null;
  const out =
    /** @type {{ hookSpecificOutput: { permissionDecision: string, permissionDecisionReason: string } }} */ (
      parseJSON(r.stdout)
    ).hookSpecificOutput;
  return { decision: out.permissionDecision, reason: out.permissionDecisionReason };
}

const API_WRITE = "gh api repos/o/r/issues/3/comments -f body=x";

test("C3a: other matchers blind, the classifier loads on its own and still judges", () => {
  const root = blindInstall(true);
  const ik = path.join(root, "ui", "server", "cli", "issuekit.js");
  const api = runHook(root, API_WRITE);
  assert.equal(api?.decision, "deny");
  assert.equal(api?.reason, rawIssueWriteDeny("gh api POST repos/o/r/issues/3/comments", ik));
  const issue = runHook(root, "gh issue close 3");
  assert.equal(issue?.decision, "deny");
  assert.equal(issue?.reason, rawIssueWriteDeny("gh issue close", ik));
  assert.equal(runHook(root, "gh issue view 3"), null, "a read is allowed");
  assert.equal(runHook(root, "ls -la"), null, "an unrelated command is allowed");
});

test("C3b: the classifier itself cannot be loaded, every gh issue/api command is refused", () => {
  const root = blindInstall(false);
  for (const cmd of [API_WRITE, "gh issue close 3", "gh issue view 3"]) {
    const r = runHook(root, cmd);
    assert.equal(r?.decision, "deny", cmd);
    assert.match(r?.reason ?? "", /raw issue-write check could not be loaded/, cmd);
    assert.match(r?.reason ?? "", /Reinstall the framework/, cmd);
  }
  assert.equal(runHook(root, "ls -la"), null, "an unrelated command is allowed");
  assert.equal(runHook(root, "gh pr view 3"), null, "a gh command naming neither is allowed");
});
