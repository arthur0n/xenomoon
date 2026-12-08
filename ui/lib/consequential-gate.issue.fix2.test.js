// Raw issue writes (#114), fix round 2: a file-descriptor prefix before a heredoc or a redirection
// (D1), help requests only in their bare form (D2), the hook's crude degraded check (D3), and
// GraphQL lexical rules — a comment ends at `\r` too, `\"""` does not close a block string (D4).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { readCommand } from "./consequential.read.js";

/** The raw issue write the reader finds, or null. @param {string} cmd */
const rawWrite = (cmd) => readCommand(cmd).rawIssueWrite;
import { lexSegments } from "./shell-read.js";
import { parseJSON } from "./json.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GATE = path.join(HERE, "..", "..", "plugin", "hooks", "consequential-gate.mjs");

/** @param {string[]} cmds @returns {string[]} the commands the matcher misses */
const missed = (cmds) => cmds.filter((c) => rawWrite(c) === null);
/** @param {string[]} cmds @returns {string[]} the commands the matcher refuses */
const caught = (cmds) => cmds.filter((c) => rawWrite(c) !== null);

// ── D1: file-descriptor prefixes ─────────────────────────────────────────────

test("D1: a descriptor prefix before a heredoc or a redirection is not the command word", () => {
  assert.deepEqual(
    missed([
      "0<<EOF gh issue close 3\nEOF",
      "0<<-EOF gh issue close 3\n\tEOF",
      "3<<'EOF' gh issue close 3\nEOF",
      "0<<<x gh issue close 3",
      "{fd}</dev/null gh issue close 3",
      "{fd}<<EOF gh issue close 3\nEOF",
      "{out}>log gh api repos/o/r/issues/3/comments -f body=x",
      "gh {fd}>/dev/null issue close 3",
    ]),
    [],
  );
});

test("D1: reads with descriptor prefixes pass; quoted or standalone numbers stay words", () => {
  assert.deepEqual(
    caught(["gh issue view 3 2>&1", "0<<EOF gh issue view 3\nEOF", "{fd}</dev/null gh issue list"]),
    [],
  );
  assert.deepEqual(lexSegments("gh issue close 3"), [["gh", "issue", "close", "3"]]);
  assert.deepEqual(lexSegments("echo '2'>f"), [["echo", "2"]]);
  assert.deepEqual(lexSegments("echo \\2>f"), [["echo", "2"]]);
  assert.deepEqual(lexSegments("echo 2 >f"), [["echo", "2"]]);
});

// ── D2: only bare help forms ─────────────────────────────────────────────────

test("D2: `--help=<x>`, `-h=<x>` and a `gh api -h` do not exempt a write", () => {
  assert.deepEqual(
    missed([
      "gh api repos/o/r/issues/3/comments -f body=x --help=false",
      "gh api repos/o/r/issues/3/comments -f body=x --help=",
      "gh api repos/o/r/issues/3/comments -f body=x -h=false",
      "gh api -X POST repos/o/r/issues/3/comments -h",
      "gh api -ih repos/o/r/issues/3/comments -f body=x",
      "gh issue close 3 --help=false",
      "gh issue close 3 -h=false",
    ]),
    [],
  );
});

test("D2: the bare help forms still pass", () => {
  assert.deepEqual(
    caught([
      "gh issue close --help",
      "gh issue close 3 -h",
      "gh api repos/o/r/issues/3/comments -f body=x --help",
    ]),
    [],
  );
});

// ── D4: GraphQL lexical rules ────────────────────────────────────────────────

test("D4: a CR ends a GraphQL comment; an escaped triple quote does not end a block string", () => {
  const cases = /** @type {[string, string][]} */ ([
    ["gh api graphql -f 'query=# note\rmutation { addComment(input: {}) { x } }'", "addComment"],
    ["gh api graphql -f 'query=# a\r\nmutation { closeIssue(input: {}) { x } }'", "closeIssue"],
    [
      String.raw`gh api graphql -f 'query=query { f(a: """x\""" y """) { z } } mutation { addComment(input: {body: """w"""}) { x } }'`,
      "addComment",
    ],
    ["gh api graphql -f 'query=﻿mutation { , addComment(input: {}) { x } }'", "addComment"],
  ]);
  for (const [cmd, field] of cases) assert.equal(rawWrite(cmd), `gh api graphql ${field}`, cmd);
});

// The attack cases above already change verdict when a lexical rule is removed: case 1 (a comment
// ended by a lone CR, then a real mutation) goes red without the CR rule; case 3 (a block string
// with `\"""`, closed, then a real mutation) goes red without the escaped-triple-quote rule.
test("D4: a read whose comment or string CONTAINS a mutation, with nothing after it, passes", () => {
  assert.deepEqual(
    caught([
      "gh api graphql -f 'query=query { viewer { login } } # } mutation { addComment(input: {}) { x } }'",
      'gh api graphql -f \'query=query { f(a: """ ) } } mutation { addComment(input: {}) { x } } """) { z } }\'',
      String.raw`gh api graphql -f 'query=query { f(a: " ) } } mutation { closeIssue(input: {}) { x } } ") { z } }'`,
    ]),
    [],
  );
});

// ── E1: glued redirections ───────────────────────────────────────────────────

test("E1: glued redirections before the command word do not hide it", () => {
  assert.deepEqual(
    missed([
      "2>&1<<'EOF' gh issue comment 3 --body-file -\nReviewed.\nEOF",
      "2>&1<<EOF gh issue close 3\nEOF",
      "1>&2<<<x gh issue close 3",
      ">&2 2>&1 gh issue close 3",
      "</dev/null>/dev/null gh issue close 3",
      "2>&1>/dev/null gh issue close 3",
    ]),
    [],
  );
});

test("E1: the same redirections before a read pass", () => {
  assert.deepEqual(
    caught([
      "2>&1<<'EOF' gh issue view 3\nReviewed.\nEOF",
      "2>&1<<EOF gh issue view 3\nEOF",
      "1>&2<<<x gh issue view 3",
      ">&2 2>&1 gh issue view 3",
      "</dev/null>/dev/null gh issue view 3",
      "2>&1>/dev/null gh issue view 3",
    ]),
    [],
  );
});

// ── D3: the hook's degraded check ────────────────────────────────────────────

const roots = /** @type {string[]} */ ([]);
after(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

/** Run a copy of the hook installed WITHOUT the classifier (a broken install).
 * @param {string} command */
function runBlindHook(command) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "xm-blind-gate2-")));
  roots.push(root);
  mkdirSync(path.join(root, "plugin", "hooks"), { recursive: true });
  const gate = path.join(root, "plugin", "hooks", "consequential-gate.mjs");
  copyFileSync(GATE, gate);
  const input = JSON.stringify({ tool_input: { command }, cwd: root });
  const r = spawnSync("node", [gate], { input, encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 0, r.stderr);
  if (r.stdout === "") return null;
  return /** @type {{ hookSpecificOutput: { permissionDecision: string } }} */ (parseJSON(r.stdout))
    .hookSpecificOutput.permissionDecision;
}

test("D3: degraded, `gh` bounded by any non-word character with issue/api anywhere is refused", () => {
  for (const cmd of [
    "gh</dev/null issue close 3",
    "(gh issue close 3)",
    "/usr/local/bin/gh issue close 3",
    '"gh" issue close 3',
    "gh>out api repos/o/r/issues/3/comments -f body=x",
  ])
    assert.equal(runBlindHook(cmd), "deny", cmd);
  assert.equal(runBlindHook("ls -la"), null, "an unrelated command is allowed");
  assert.equal(runBlindHook("gh pr view 3"), null, "a gh command naming neither is allowed");
  assert.equal(runBlindHook("ghost issue x"), null, "`gh` inside a word is not gh");
});
