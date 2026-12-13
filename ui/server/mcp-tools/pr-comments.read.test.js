// #165 F3/F4/F7/F8: the issue's PRs are found without a worktree, both paging levels are read to
// the end, only unresolved threads give entries (one per comment), any page error refuses the
// whole read, and the develop → main PR joins once the issue's branch is merged. A fake gh.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { bodySha, readPrComments } from "./pr-comments.read.js";

const HEAD = "A".repeat(40);
/** @type {import("./pr-comments.read.js").PrPlace} */
const PLACE = { codeDir: "/code", repo: "o/r", branchStart: "fix/165-", develop: "develop", main: "main" }; // prettier-ignore
const page = (/** @type {unknown[]} */ nodes, /** @type {string | null} */ next) => ({ pageInfo: { hasNextPage: next !== null, endCursor: next }, nodes }); // prettier-ignore
const c = (/** @type {string} */ id, author = "bot[bot]") => ({ id, author: { login: author }, body: `body ${id}` }); // prettier-ignore
const thread = (/** @type {string} */ id, /** @type {boolean} */ resolved, /** @type {unknown} */ comments) => ({ id, isResolved: resolved, isOutdated: false, path: "a.js", line: 4, originalLine: 4, comments }); // prettier-ignore
const threads = (/** @type {unknown} */ conn) => JSON.stringify({ data: { repository: { pullRequest: { headRefOid: HEAD, reviewThreads: conn } } } }); // prettier-ignore

/** @typedef {{ number: number, head: string, base: string, state: "open" | "closed", merged_at?: string | null }} FakePr */
/** A fake gh: `pulls` answers the REST pull list by its query (state, base); `fail` names a state
 * whose list fails; `pages` answers the graphql calls keyed `threads:<pr>:<after>` / `more:<thread>:<after>`.
 * @param {{ pulls?: FakePr[], fail?: string, pages: Record<string, string | null> }} f */
function fakeRun(f) {
  /** @type {string[]} */ const calls = [];
  /** @type {import("./publish-parts.io.js").Run} */
  const run = async (cmd, args) => {
    assert.ok(calls.length < 100, "endless loop");
    /** @type {Record<string, string | undefined>} */
    const vars = Object.fromEntries(args.filter((a, i) => (args[i - 1] === "-f" || args[i - 1] === "-F") && !a.startsWith("query=")).map((a) => /** @type {[string, string]} */ (a.split("=")))); // prettier-ignore
    if (args[1] !== "graphql") {
      assert.deepEqual([args[0], args[1], args[3]], ["api", "--paginate", "--jq"], "every page of the REST list"); // prettier-ignore
      const url = new URL(`https://x/${args[2]}`);
      assert.equal(url.pathname, "/repos/o/r/pulls");
      const q = url.searchParams;
      assert.equal(q.get("per_page"), "100");
      calls.push(`pulls ${q.toString()}`);
      assert.match(args[4] ?? "", /number.*head: \.head\.ref.*base: \.base\.ref.*merged_at/, "the jq projection"); // prettier-ignore
      if (q.get("state") === f.fail) return { code: 1, stdout: "", stderr: "HTTP 502" };
      if (f.fail === "silent") return { code: 0, stdout: "", stderr: "jq: error: HTTP 502" };
      const rows = (f.pulls ?? []).filter((r) => r.state === q.get("state") && (!q.has("base") || r.base === q.get("base")) && (!q.has("head") || r.head === q.get("head"))); // prettier-ignore
      return { code: 0, stdout: rows.map(({ number, head, base, merged_at = null }) => JSON.stringify({ base, head, merged_at, number })).join("\n"), stderr: "" }; // prettier-ignore
    }
    const query = args.find((a) => a.startsWith("query=")) ?? "";
    const key = query.includes("reviewThreads") ? `threads:${vars.pr}:${vars.after ?? ""}` : `more:${vars.id}:${vars.after}`; // prettier-ignore
    const out = f.pages[key];
    calls.push(`${cmd} ${args.slice(0, 2).join(" ")}`);
    return out === null || out === undefined ? { code: 1, stdout: "", stderr: "HTTP 502" } : { code: 0, stdout: out, stderr: "" }; // prettier-ignore
  };
  return { run, calls };
}
/** An open PR. @param {number} number @param {string} head @param {string} [base] @returns {FakePr} */
const open = (number, head, base = "develop") => ({ number, head, base, state: "open" });
/** A closed PR, merged unless `merged` is false. @param {number} number @param {string} head
 * @param {string} base @param {boolean} [merged] @returns {FakePr} */
const closed = (number, head, base, merged = true) => ({ number, head, base, state: "closed", merged_at: merged ? "2026-12-01T00:00:00Z" : null }); // prettier-ignore

const PAGES = {
  "threads:7:": threads(page([thread("T1", false, page([c("C1"), c("C2")], "k1")), thread("T2", true, page([c("C9")], null))], "p2")), // prettier-ignore
  "more:T1:k1": JSON.stringify({ data: { node: { comments: page([c("C3", "alice")], null) } } }),
  "threads:7:p2": threads(page([thread("T3", false, page([c("C4")], null))], null)),
};

test("read: 2 thread pages, a thread with 2 comment pages, a resolved thread -> one entry per unresolved comment", async () => {
  const { run } = fakeRun({ pulls: [open(7, "fix/165-x"), open(8, "fix/1650-y")], pages: PAGES }); // prettier-ignore
  const r = await readPrComments({ issue: "#165", projectDir: "/p", run, locate: () => PLACE });
  assert.ok(r.ok, JSON.stringify(r));
  assert.equal(r.codeDir, "/code");
  assert.equal(r.prs.length, 1);
  const pr = r.prs[0];
  assert.equal(pr?.head, HEAD.toLowerCase());
  assert.deepEqual(pr?.comments.map((x) => [x.commentId, x.threadId, x.author]), [["C1", "T1", "bot[bot]"], ["C2", "T1", "bot[bot]"], ["C3", "T1", "alice"], ["C4", "T3", "bot[bot]"]]); // prettier-ignore
  assert.deepEqual(pr?.comments[0], { pr: 7, commentId: "C1", threadId: "T1", author: "bot[bot]", path: "a.js", line: 4, outdated: false, body: "body C1", bodySha: bodySha("body C1") }); // prettier-ignore
});

test("read: a failing second thread page refuses the whole read", async () => {
  const { run } = fakeRun({ pulls: [open(7, "fix/165-x")], pages: { ...PAGES, "threads:7:p2": null } }); // prettier-ignore
  const r = await readPrComments({ issue: 165, projectDir: "/p", run, locate: () => PLACE });
  assert.equal(r.ok, false);
  assert.match(r.ok ? "" : r.message, /could not be read.*HTTP 502/);
});

test("read: a failing or malformed second comment page refuses the whole read", async () => {
  for (const bad of [null, JSON.stringify({ data: { node: { comments: { nodes: [] } } } })]) {
    const { run } = fakeRun({ pulls: [open(7, "fix/165-x")], pages: { ...PAGES, "more:T1:k1": bad } }); // prettier-ignore
    const r = await readPrComments({ issue: 165, projectDir: "/p", run, locate: () => PLACE });
    assert.equal(r.ok, false, String(bad));
  }
});

test("read: the open develop -> main PR joins once a PR of the issue's branch is merged into develop", async () => {
  const pages = {
    "threads:12:": threads(page([thread("T5", false, page([c("C5")], null))], null)),
  };
  const pulls = [closed(9, "fix/165-x", "develop"), open(12, "develop", "main"), open(13, "develop", "release"), open(14, "feature", "main")]; // prettier-ignore
  const { run, calls } = fakeRun({ pulls, pages });
  const r = await readPrComments({ issue: 165, projectDir: "/p", run, locate: () => PLACE });
  assert.ok(r.ok, JSON.stringify(r));
  assert.deepEqual(r.prs.map((p) => [p.pr, p.comments.length]), [[12, 1]]); // prettier-ignore
  assert.deepEqual(calls.filter((x) => x.startsWith("pulls")), ["pulls state=open&per_page=100", "pulls state=closed&base=develop&per_page=100"]); // prettier-ignore
});

test("read: a merged PR of the issue's branch into another base, or a closed unmerged one into develop -> no develop -> main PR", async () => {
  const pulls = [closed(9, "fix/165-x", "release"), closed(10, "fix/165-y", "develop", false), closed(11, "fix/166-x", "develop"), open(12, "develop", "main")]; // prettier-ignore
  const { run } = fakeRun({ pulls, pages: {} });
  const r = await readPrComments({ issue: 165, projectDir: "/p", run, locate: () => PLACE });
  assert.deepEqual(r, { ok: true, codeDir: "/code", prs: [] });
});

test("read: no open develop -> main PR -> the closed PRs are never listed", async () => {
  const { run, calls } = fakeRun({ pulls: [closed(9, "fix/165-x", "develop"), open(13, "develop", "release")], pages: {} }); // prettier-ignore
  const r = await readPrComments({ issue: 165, projectDir: "/p", run, locate: () => PLACE });
  assert.deepEqual(r, { ok: true, codeDir: "/code", prs: [] });
  assert.deepEqual(calls, ["pulls state=open&per_page=100"]);
});

test("read: a failing open or closed PR list refuses the whole read", async () => {
  // "silent": gh ends with 0, no output and an error text (a jq error): a failed list, not "no PRs".
  for (const fail of ["open", "closed", "silent"]) {
    const { run } = fakeRun({ pulls: [closed(9, "fix/165-x", "develop"), open(12, "develop", "main")], fail, pages: {} }); // prettier-ignore
    const r = await readPrComments({ issue: 165, projectDir: "/p", run, locate: () => PLACE });
    assert.equal(r.ok, false, fail);
    assert.match(r.ok ? "" : r.message, /could not be read.*HTTP 502/);
  }
});

test("read: a next page with an empty or no cursor, or a cursor seen before, refuses the whole read", async () => {
  const bad = {
    "threads repeat": { "threads:7:p2": threads(page([], "p2")) },
    "threads empty": { "threads:7:p2": threads(page([], "")) },
    "comments null": { "more:T1:k1": JSON.stringify({ data: { node: { comments: { pageInfo: { hasNextPage: true, endCursor: null }, nodes: [] } } } }) }, // prettier-ignore
    "comments repeat": { "more:T1:k1": JSON.stringify({ data: { node: { comments: page([], "k1") } } }) }, // prettier-ignore
  };
  for (const [name, over] of Object.entries(bad)) {
    const { run } = fakeRun({ pulls: [open(7, "fix/165-x")], pages: { ...PAGES, ...over } });
    const r = await readPrComments({ issue: 165, projectDir: "/p", run, locate: () => PLACE });
    assert.equal(r.ok, false, name);
    assert.match(r.ok ? "" : r.message, /no cursor|same cursor twice/, name);
  }
});

test("read: a project folder with no code repo gives no pull requests, gh never asked", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xeno-pr-read-nocode-"));
  try {
    const { run, calls } = fakeRun({ pages: {} });
    const r = await readPrComments({ issue: 165, projectDir: dir, run });
    assert.deepEqual(r, { ok: true, codeDir: "", prs: [] });
    assert.deepEqual(calls, []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
