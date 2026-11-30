// `issuekit show <N> --piece prd` (#114 delivery c): the marked prd comment, else the old PRD link
// hand-written in the body (or in the kept original text), else `no PRD on #N`. No gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { oldPrdLines, pieceFlag, pieceOf, recordOf } from "./issuekit-show.js";
import { renderRecord } from "../../lib/issue-kinds.js";
import { markOf } from "../../lib/issue-texts.js";

/** @param {string} body */
const c = (body) => ({ body, author: { login: "bot" }, createdAt: "2026-11-29T10:00:00Z" });
/** @param {string} body @param {Array<{ body: string }>} [comments] */
const node = (body, comments = []) => ({ number: 9, title: "t", body, comments });
/** @param {string} p */
const prdOf = (p) => renderRecord("prd", { prd: p, acceptance: ["it works"] }, { issue: 9 });

const OLD_BODY = [
  "**PRD:** design/stats.md",
  "",
  "**What happened:** blank page",
  "",
  "**Acceptance**",
  "- GET /stats returns 200",
  "- [human check] reads well",
].join("\n");

test("--piece prd is accepted", () => {
  assert.equal(pieceFlag({ piece: "prd" }), "prd");
});

test("prd: the marked comment is printed whole; of two, the OLDEST (the one the writer replaces)", () => {
  const first = prdOf("design/a.md");
  const issue = node(OLD_BODY, [c("chatter"), c(first), c(prdOf("design/b.md"))]);
  assert.equal(pieceOf(issue, "prd"), first);
  assert.equal(recordOf(issue, "prd")?.body, first);
});

test("prd: no marked comment — the old PRD line and the Acceptance block right after it, from the body", () => {
  const body = [
    "**PRD:** design/stats.md",
    "**Acceptance** — each one is checkable:",
    "- GET /stats returns 200",
    "  with the session",
    "",
    "- the list is sorted",
    "",
    "**What happened:** blank page",
    "- not part of it",
  ].join("\n");
  assert.equal(
    pieceOf(node(`Intro\n\n${body}`), "prd"),
    [
      "old PRD link in the body of #9:",
      "**PRD:** design/stats.md",
      "**Acceptance** — each one is checkable:",
      "- GET /stats returns 200",
      "  with the session",
      "",
      "- the list is sorted",
    ].join("\n"),
  );
});

test("prd: the Acceptance block may follow the PRD line after a blank line; a list after a blank line too", () => {
  const body = "**PRD:** design/x.md\n\n**Acceptance:**\n\n1. one\n2. two\n\nnext section";
  assert.deepEqual(oldPrdLines(body), [
    "**PRD:** design/x.md",
    "",
    "**Acceptance:**",
    "",
    "1. one",
    "2. two",
  ]);
});

test("prd: a PRD line not followed by an Acceptance block prints the PRD line alone", () => {
  assert.equal(
    pieceOf(node(OLD_BODY), "prd"),
    "old PRD link in the body of #9:\n**PRD:** design/stats.md",
  );
  assert.deepEqual(oldPrdLines("**PRD:** design/x.md\n**What happened:** y\n**Acceptance**\n- a"), [
    "**PRD:** design/x.md",
  ]);
});

test("prd: a body with no PRD line falls back to the kept original comment, quotes taken off", () => {
  const kept = [
    markOf("original"),
    "**The original text of this issue**, kept in the thread:",
    "",
    "> **PRD:** design/old.md",
    ">",
    "> **Acceptance**",
    "> - it loads",
    ">",
    "> **Env:** prod",
  ].join("\n");
  const issue = node("What: the contract\n<!-- issuekit:record kind=contract -->", [c(kept)]);
  assert.equal(
    pieceOf(issue, "prd"),
    "old PRD link in the body of #9:\n**PRD:** design/old.md\n\n**Acceptance**\n- it loads",
  );
});

test("oldPrdLines: no Acceptance block, same paragraph, two paragraphs later, none at all", () => {
  assert.deepEqual(oldPrdLines("**PRD:** design/x.md\n**What:** y"), ["**PRD:** design/x.md"]);
  assert.deepEqual(oldPrdLines("**PRD:** design/x.md\n**Acceptance:**\n- a\n- b\n\nnext"), [
    "**PRD:** design/x.md",
    "**Acceptance:**",
    "- a",
    "- b",
  ]);
  assert.deepEqual(oldPrdLines("**PRD:** design/x.md\n\nfoo\n\n**Acceptance:**\n- a"), [
    "**PRD:** design/x.md",
  ]);
  assert.equal(oldPrdLines("text only\n\n**What:** a"), null);
  assert.deepEqual(oldPrdLines("  **PRD:** design/x.md"), ["**PRD:** design/x.md"]);
});

test("oldPrdLines: CRLF line endings read the same as LF", () => {
  assert.deepEqual(
    oldPrdLines("**PRD:** design/x.md\r\n\r\n**Acceptance:**\r\n- a\r\n- b\r\n\r\nnext\r\n"),
    ["**PRD:** design/x.md", "", "**Acceptance:**", "- a", "- b"],
  );
});

test("oldPrdLines: a PRD example inside a code fence is not an issue's PRD link", () => {
  for (const body of [
    "Example:\n```\n**PRD:** design/example.md\n**Acceptance:**\n- a\n```\n",
    "~~~md\n**PRD:** design/example.md\n~~~",
    "   ```\n**PRD:** design/example.md\n   ```",
    // a shorter or other-character fence does not close the block
    "````\n```\n~~~~\n**PRD:** design/example.md\n````",
    "````\n```\n**PRD:** design/example.md\n````",
    "~~~\n```\n**PRD:** design/example.md\n~~~",
    "```\n```js\n**PRD:** design/example.md\n```",
    // an unclosed fence hides everything after it
    "```\nnever closed\n\n**PRD:** design/example.md",
  ])
    assert.equal(oldPrdLines(body), null, body);
});

test("oldPrdLines: the real link after a closed fence is read; a fence ends its block and is never returned", () => {
  assert.deepEqual(
    oldPrdLines(
      "```\n**PRD:** design/example.md\n```\n**PRD:** design/real.md\n**Acceptance:**\n- a\n```\nx\n```",
    ),
    ["**PRD:** design/real.md", "**Acceptance:**", "- a"],
  );
  assert.deepEqual(oldPrdLines("**PRD:** design/x.md\n```\n**Acceptance:**\n- a\n```"), [
    "**PRD:** design/x.md",
  ]);
  assert.deepEqual(
    oldPrdLines("**PRD:** design/x.md\n\n**Acceptance:**\n- a\n~~~\nz\n~~~\n\n- b"),
    ["**PRD:** design/x.md", "", "**Acceptance:**", "- a"],
  );
  assert.deepEqual(oldPrdLines("**PRD:** design/x.md\n\n**Acceptance:**\n- a\n\n```\n- b\n```"), [
    "**PRD:** design/x.md",
    "",
    "**Acceptance:**",
    "- a",
  ]);
  // four spaces is an indented line, not a fence: the block reads on
  assert.deepEqual(oldPrdLines("**PRD:** design/x.md\n**Acceptance:**\n- a\n    ```"), [
    "**PRD:** design/x.md",
    "**Acceptance:**",
    "- a",
    "    ```",
  ]);
});

test("prd: none at all prints `no PRD on #N`; a quoted or indented-in-text PRD word is not a link", () => {
  assert.equal(pieceOf(node("plain body", [c("chatter")]), "prd"), "no PRD on #9");
  assert.equal(pieceOf(node("see the **PRD:** later"), "prd"), "no PRD on #9");
  assert.equal(pieceOf({ number: 9 }, "prd"), "no PRD on #9");
  assert.equal(recordOf(node(""), "prd"), null);
});
