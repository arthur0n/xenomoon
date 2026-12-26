// The review-comments gate (#165): every unresolved comment of the issue's open PRs, read through a
// fake gh at question time, needs a saved row with both verdicts at the same head and fingerprint.
import { test } from "node:test";
import assert from "node:assert/strict";
import { commentsGate } from "./pr-comments.gate.js";
import { bodySha } from "./pr-comments.read.js";

/** @typedef {import("../../lib/types.js").CommentsRecord} CommentsRecord */

/** A GitHub with open PR #7 of #165 at `head`; `comments` of one unresolved thread.
 * @param {{ head?: string, comments?: { id: string, body: string }[], open?: number[], fail?: boolean }} [gh] */
function fakeRun(gh = {}) {
  const {
    head = "abc",
    comments = [{ id: "C1", body: "fix this" }],
    open = [7],
    fail = false,
  } = gh;
  /** @type {string[][]} */ const calls = [];
  /** @type {import("./publish-parts.io.js").Run} */
  const run = async (_cmd, args) => {
    calls.push(args);
    if (fail) return { code: 1, stdout: "", stderr: "HTTP 502" };
    if (args[1] === "--paginate") {
      const closed = String(args[2]).includes("state=closed");
      const rows = closed ? [] : open.map((n) => JSON.stringify({ number: n, head: `feat/165-x${n}`, base: "develop", merged_at: null })); // prettier-ignore
      return { code: 0, stdout: rows.join("\n"), stderr: "" };
    }
    const nodes = [{ id: "T1", isResolved: false, isOutdated: false, path: "a.js", line: 3, comments: { pageInfo: { hasNextPage: false }, nodes: comments.map((c) => ({ id: c.id, author: { login: "bot" }, body: c.body })) } }]; // prettier-ignore
    const data = { repository: { pullRequest: { headRefOid: head, reviewThreads: { pageInfo: { hasNextPage: false }, nodes } } } }; // prettier-ignore
    return { code: 0, stdout: JSON.stringify({ data }), stderr: "" };
  };
  return { run, calls };
}

/** The place of the PRs; `pushToMain` has develop = main. @param {boolean} [pushToMain] */
const locate =
  (pushToMain = false) =>
  () => ({
    codeDir: "/code",
    repo: "acme/app",
    branchStart: "feat/165-",
    develop: pushToMain ? "main" : "develop",
    main: "main",
  });

/** A complete saved row of comment `id` with body `body`. @param {string} id @param {string} body
 * @param {Partial<import("../../lib/types.js").CommentRow>} [over] */
const row = (id, body, over = {}) => ({
  pr: 7,
  commentId: id,
  threadId: "T1",
  bodySha: bodySha(body),
  author: "bot",
  path: "a.js",
  line: 3,
  excerpt: body,
  onPr: "unresolved",
  inCode: "present",
  fresh: "valid: yes",
  codex: "valid: yes",
  fix: "none",
  ...over, // prettier-ignore
});

/** A saved table at `head` with `rows`. @returns {CommentsRecord} */
const table = (rows = [row("C1", "fix this")], head = "abc") => ({
  at: "2026-12-13T00:00:00.000Z",
  prs: [{ pr: 7, head }],
  rows,
});

/** Run the gate. @param {ReturnType<typeof fakeRun>["run"]} run @param {CommentsRecord | null} saved
 * @param {boolean} [pushToMain] */
const gate = (run, saved, pushToMain) =>
  commentsGate({
    issue: "165",
    projectDir: "/p",
    run,
    readComments: () => saved,
    locate: locate(pushToMain),
  });

/** @param {{ ok: boolean, message?: string }} r */
const refused = (r) => {
  assert.equal(r.ok, false);
  return String(r.message);
};

test("an unresolved comment and no saved table: refused, naming the count and mcp__ui__pr_comments", async () => {
  const msg = refused(await gate(fakeRun().run, null));
  assert.match(msg, /^question refused: 1 unresolved review comment/);
  assert.match(msg, /mcp__ui__pr_comments with \{issue: 165\}/);
  assert.match(msg, /PR #7/);
});

test("complete rows at the same head and fingerprint: allowed", async () => {
  assert.deepEqual(await gate(fakeRun().run, table()), { ok: true });
});

test("an edited comment (another body fingerprint): refused", async () => {
  const { run } = fakeRun({ comments: [{ id: "C1", body: "fix this, and that" }] });
  refused(await gate(run, table()));
});

test("a new comment in an old thread: refused, counting only the new one", async () => {
  const { run } = fakeRun({
    comments: [
      { id: "C1", body: "fix this" },
      { id: "C2", body: "fix this" },
    ],
  });
  assert.match(refused(await gate(run, table())), /: 1 unresolved review comment/);
});

test("the PR head moved since the table was saved: refused", async () => {
  refused(await gate(fakeRun({ head: "def" }).run, table()));
});

test("an incomplete row, or a row missing a verdict: refused", async () => {
  refused(
    await gate(fakeRun().run, table([row("C1", "fix this", { incomplete: "Codex failed" })])),
  );
  refused(await gate(fakeRun().run, table([row("C1", "fix this", { codex: "" })])));
  refused(await gate(fakeRun().run, table([row("C1", "fix this", { fresh: "" })])));
});

test("a read error: refused with the read's message", async () => {
  const msg = refused(await gate(fakeRun({ fail: true }).run, table()));
  assert.match(msg, /review comments could not be read: .*HTTP 502/);
});

test("no open pull request: allowed, the saved table is not read", async () => {
  let reads = 0;
  const r = await commentsGate({ issue: "165", projectDir: "/p", run: fakeRun({ open: [] }).run, readComments: () => (reads++, null), locate: locate() }); // prettier-ignore
  assert.deepEqual(r, { ok: true });
  assert.equal(reads, 0);
});

test("no code repo: allowed without any gh call", async () => {
  const { run, calls } = fakeRun();
  assert.deepEqual(await commentsGate({ issue: "165", projectDir: "/p", run, readComments: () => null, locate: () => null }), { ok: true }); // prettier-ignore
  assert.equal(calls.length, 0);
});

test("a push-to-main project with an open PR and no table: refused (the publish way exempts nothing)", async () => {
  refused(await gate(fakeRun().run, null, true));
});

test('#265: the hint quotes a repo key ({issue: "x#165"}); a bare number prints as before', async () => {
  const r = await commentsGate({ issue: "x#165", projectDir: "/p", run: fakeRun().run, readComments: () => null, locate: locate() }); // prettier-ignore
  assert.equal(r.ok, false);
  assert.match(r.ok ? "" : r.message, /of x#165 .*\{issue: "x#165"\} first/);
  const bare = await commentsGate({ issue: "165", projectDir: "/p", run: fakeRun().run, readComments: () => null, locate: locate() }); // prettier-ignore
  assert.match(bare.ok ? "" : bare.message, /\{issue: 165\} first/);
});
