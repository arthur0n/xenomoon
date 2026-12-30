// The one rule of which files count as setup files (#331): CLAUDE.md, .gitignore, library entries.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  asksToOpenIssue,
  changeKind,
  changesRefusal,
  namesSetupOf,
  offersSetupIssue,
  setupGroup,
} from "./setup-files.js";

test("the owner's message names a setup file as a whole word or file name only", () => {
  const lines = [".gitignore — ignore dist"];
  assert.equal(namesSetupOf("open an issue for the .gitignore", lines), true);
  assert.equal(namesSetupOf("open an issue for mygitignoreparser", lines), false);
  assert.equal(namesSetupOf("open an issue for the claude.mdx file", ["CLAUDE.md — x"]), false);
  assert.equal(namesSetupOf("open an issue for librarycard", ["library entries — x"]), false);
});

test("each setup line is one setup file, by what its target is", () => {
  assert.equal(setupGroup("docs/library/decisions/gitignore.md"), "library");
  assert.equal(setupGroup(".claude/library/claude.md"), "library");
  assert.equal(setupGroup("web/CLAUDE.md"), "instructions");
  assert.equal(setupGroup("project instructions"), "instructions");
  assert.equal(setupGroup(".gitignore"), "gitignore");
  assert.equal(setupGroup("src/gitignore-parser.js"), null);
  const library = ["docs/library/decisions/gitignore.md — new decision"];
  assert.equal(namesSetupOf("open an issue for the .gitignore", library), false);
  assert.equal(namesSetupOf("open an issue for the library entry", library), true);
});

test("a line's file or area: setup files by file and by usual name, an unclear area, other work", () => {
  /** @type {Array<[string, string | null]>} */
  const cases = [
    ["CLAUDE.md — add the test command", "setup"],
    ["web/CLAUDE.md — add the test command", "setup"],
    ["`.gitignore` — ignore dist", "setup"],
    ["project instructions — name the rule", "setup"],
    ["library entries — the worktree decision", "setup"],
    [".claude/library/decisions/x.md — new entry", "setup"],
    ["docs/library/findings/y.md - new finding", "setup"],
    ["CLAUDE.md, .gitignore — both", "setup"],
    ["docs — tidy up", "unclear"],
    ["CLAUDE.md and docs — tidy", "unclear"],
    ["README.md — say how to start", "other"],
    ["CLAUDE.md, src/app.js — both", "other"],
    ["update CLAUDE.md", null],
    ["src/app.js —   ", null],
    ["src/app.js — \r\n ", null],
    ["docs/library — new decision", "setup"],
    [".claude/library/ — new entry", "setup"],
    ["/wt/alpha-app-12/docs/library/decisions/x.md — new", "setup"],
    ["src/library/search.js — faster search", "other"],
    ["docs/library-notes/x.md — note", "other"],
  ];
  for (const [line, want] of cases) assert.equal(changeKind(line), want, line);
});

test("the lines of an issue: one line of other work opens it; else the refusal says why", () => {
  assert.equal(changesRefusal(["CLAUDE.md — x", "src/a.js — y"]), null);
  assert.deepEqual(changesRefusal(["CLAUDE.md — x", "library entries — y"]), { kind: "setup" });
  assert.deepEqual(changesRefusal(["CLAUDE.md — x", "docs — y"]), { kind: "unclear", line: "docs — y" }); // prettier-ignore
  assert.deepEqual(changesRefusal([]), { kind: "none" });
  assert.deepEqual(changesRefusal(undefined), { kind: "none" });
  assert.deepEqual(changesRefusal(["no dash"]), { kind: "form", line: "no dash" });
});

test("asking to open an issue: the owner's words that ask, not those that tell or ask why", () => {
  for (const yes of [
    "open an issue for that",
    "Please file a new issue",
    "Open issue #12",
    "create one issue",
  ])
    assert.equal(asksToOpenIssue(yes), true, yes);
  for (const no of [
    "The orchestrator opened an issue",
    "you cannot create library without issue?",
    "add it to issue #12",
  ])
    assert.equal(asksToOpenIssue(no), false, no);
  assert.equal(offersSetupIssue("Open an issue to change CLAUDE.md?"), true);
  assert.equal(offersSetupIssue("Open an issue for the stats page?"), false);
  assert.equal(offersSetupIssue("Add the CLAUDE.md change to issue #12?"), false);
});
