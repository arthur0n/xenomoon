// The owner's order in the chat (#334): the words must be his, typed in this chat, from a message
// that opened no files yet; each file must be a file of the repo's own folder.
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { afterFlow, openOrder, orderCheck } from "./task-tool.order.js";
import { openByOrder, readOwnState, startSetupChat, inSetup, updateOwnState } from "../../lib/own-folder-changes.js"; // prettier-ignore
import { testTempDir } from "../../lib/test-temp-dir.js";

const project = () => {
  const dir = path.join(realpathSync(testTempDir("xm-order-")), "alpha-app");
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  return dir;
};
const TYPED = [{ at: "2026-12-30T10:00:00.000Z", text: "Please add the test command to CLAUDE.md and the README" }]; // prettier-ignore
/** @param {unknown} files @param {string} [words] */
const add = (files, words = "add the test command to CLAUDE.md and the README") => ({
  op: "add",
  nextIssue: { change: "CLAUDE.md, README.md — add the test command", files, words },
});

test("CLAUDE.md, .claude/CLAUDE.md and README pass, and open for this chat's turn", () => {
  const dir = project();
  const ctx = { projectDir: dir, session: "s1", typed: TYPED };
  const order = orderCheck(add(["CLAUDE.md", ".claude/CLAUDE.md", "README.md"]), ctx);
  assert.ok(order && "files" in order, JSON.stringify(order));
  assert.match(openOrder(ctx, order), /Open until this turn ends/);
  for (const f of ["CLAUDE.md", ".claude/CLAUDE.md", "README.md"])
    assert.equal(openByOrder({ projectDir: dir, session: "s1", filePath: path.join(dir, f) }), true, f); // prettier-ignore
});

test("a code file is refused: it goes through an issue", () => {
  const ctx = { projectDir: project(), session: "s1", typed: TYPED };
  const order = orderCheck(add(["CLAUDE.md", "src/app.js"]), ctx);
  assert.ok(order && "refused" in order);
  assert.match(order.refused, /src\/app\.js .*code goes through an issue/);
});

test("words the owner did not type in this chat are refused: a card answer, another chat's words", () => {
  const dir = project();
  const card = orderCheck(add(["CLAUDE.md"], "Yes"), { projectDir: dir, session: "s1", typed: TYPED }); // prettier-ignore
  assert.ok(card && "refused" in card);
  assert.match(card.refused, /not words the owner typed in this chat/);
  // Another chat: its own typed list does not hold the words.
  const other = orderCheck(add(["CLAUDE.md"]), { projectDir: dir, session: "s2", typed: [] });
  assert.ok(other && "refused" in other);
  assert.match(other.refused, /not words the owner typed in this chat/);
});

test("the owner's message must name every file: one word of an unrelated message opens nothing", () => {
  const ctx = { projectDir: project(), session: "s1", typed: [{ at: "t1", text: "Please summarize the project" }] }; // prettier-ignore
  const order = orderCheck(add(["CLAUDE.md"], "Please"), ctx);
  assert.ok(order && "refused" in order);
  assert.match(order.refused, /does not name CLAUDE\.md/);
  const half = orderCheck(add(["CLAUDE.md", "docs/setup.md"]), { ...ctx, typed: TYPED });
  assert.ok(half && "refused" in half);
  assert.match(half.refused, /does not name docs\/setup\.md:/);
  const named = orderCheck(add(["docs/setup.md"], "fix setup.md"), { ...ctx, typed: [{ at: "t2", text: "fix setup.md please" }] }); // prettier-ignore
  assert.ok(named && "files" in named, JSON.stringify(named));
});

test("a path in the owner's message names that path only, not another file of the same name", () => {
  const ctx = { projectDir: project(), session: "s1", typed: [{ at: "t1", text: "update docs/index.md with the new steps" }] }; // prettier-ignore
  const other = orderCheck(add(["design/index.md"], "update docs/index.md"), ctx);
  assert.ok(other && "refused" in other);
  assert.match(other.refused, /does not name design\/index\.md/);
  const same = orderCheck(add(["docs/index.md"], "update docs/index.md"), ctx);
  assert.ok(same && "files" in same, JSON.stringify(same));
});

test("the name check runs on the resolved path: a step back is refused, a link opens nothing by its own name", () => {
  const dir = project();
  const typed = [{ at: "t1", text: "add the new entry to the library" }];
  const ctx = { projectDir: dir, session: "s1", typed };
  const back = orderCheck(add(["docs/library/../../CLAUDE.md"], "the library"), ctx);
  assert.ok(back && "refused" in back);
  assert.match(back.refused, /`\.` or `\.\.` step is refused/);
  mkdirSync(path.join(dir, "docs", "library"), { recursive: true });
  mkdirSync(path.join(dir, "src"));
  writeFileSync(path.join(dir, "CLAUDE.md"), "rules\n");
  writeFileSync(path.join(dir, "src", "app.js"), "\n");
  symlinkSync(path.join(dir, "CLAUDE.md"), path.join(dir, "docs", "library", "entry.md"));
  symlinkSync(path.join(dir, "src", "app.js"), path.join(dir, "docs", "library", "code.md"));
  const link = orderCheck(add(["docs/library/entry.md"], "the library"), ctx);
  assert.ok(link && "refused" in link, JSON.stringify(link));
  assert.match(link.refused, /does not name CLAUDE\.md/);
  const code = orderCheck(add(["docs/library/code.md"], "the library"), ctx);
  assert.ok(code && "refused" in code);
  assert.match(code.refused, /code goes through an issue/);
});

test("a spent message opens nothing again", () => {
  const dir = project();
  const ctx = { projectDir: dir, session: "s1", typed: TYPED };
  const first = orderCheck(add(["CLAUDE.md"]), ctx);
  assert.ok(first && "files" in first);
  openOrder(ctx, first);
  const again = orderCheck(add(["README.md"]), ctx);
  assert.ok(again && "refused" in again);
  assert.match(again.refused, /one message opens files once/);
});

test("an add with no files is no order", () => {
  const ctx = { projectDir: project(), session: "s1", typed: TYPED };
  assert.equal(orderCheck({ op: "add", nextIssue: { change: "CLAUDE.md — x" } }, ctx), null);
});

test("a move past Screening ends the setup; Done without landing gives the changes back", () => {
  const dir = project();
  startSetupChat(dir, "s1");
  afterFlow({ op: "flow", issue: 5 }, false, "5", dir);
  assert.equal(inSetup(dir, "s1"), true, "the first move to Screening");
  updateOwnState(dir, (s) => s.changes.push({ file: "CLAUDE.md", why: "order", at: "t", issue: "5", copy: "abc" })); // prettier-ignore
  afterFlow({ op: "flow", issue: 5, to: "direction" }, false, "5", dir);
  assert.equal(inSetup(dir, "s1"), false);
  afterFlow({ op: "flow", issue: 5, to: "done" }, true, "5", dir);
  assert.equal(readOwnState(dir).changes[0]?.issue, "5", "landed: kept");
  afterFlow({ op: "flow", issue: 5, to: "done" }, false, "5", dir);
  assert.equal(readOwnState(dir).changes[0]?.issue, undefined, "given back");
});
