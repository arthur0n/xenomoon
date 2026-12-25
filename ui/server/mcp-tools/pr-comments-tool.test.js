// #165: the review-comments tool over fakes (read, snapshot, verdicts, store): one row per comment
// with both verdicts, saved, the list returned; a moved head or a refused snapshot saves nothing
// and the snapshot is always removed; no open PR saves an empty table; a missing block is named;
// a pause before the read, between batches, during the runs or before the save saves nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-pr-comments-tool-"));
process.env.CODEX_ENABLED = "true";
const { prComments, PAUSE_CHECK_MS } = await import("./pr-comments-tool.js");
const { runVerdicts } = await import("./pr-comments.verdicts.js");
const { prCommentsText } = await import("../../lib/pr-comments-text.js");

const HEAD = "a".repeat(40);
const NOW = "2026-12-13T10:00:00.000Z";
/** @param {number} n @param {boolean} [outdated] */
const comment = (n, outdated = false) => ({ pr: 7, commentId: `C${n}`, threadId: `TH${n}`, author: n === 1 ? "alice" : "bot[bot]", path: `src/f${n}.js`, line: n, outdated, body: `comment ${n}\nsecond line`, bodySha: `sha${n}` }); // prettier-ignore

/** @typedef {import("../../lib/types.js").CommentsRecord} CommentsRecord */
/** @typedef {import("./pr-comments.verdicts.js").Verdict} Verdict */
/** @typedef {Required<import("./pr-comments-tool.js").PrCommentsDeps>} Deps */
/** @template T @param {unknown} v @returns {T} */
const as = (v) => /** @type {T} */ (v);

/** Fakes for every dependency. `heads`: the PR head each read gives, in order. `log.pause` is
 * what readPause gives; `log.tick` the timer's callback, `log.cleared` how often it was stopped.
 * @param {{ heads?: string[], prs?: { pr: number, head: string, comments: ReturnType<typeof comment>[] }[],
 *   snapshot?: { ok: false, message: string }, verdicts?: Verdict[], runVerdicts?: Deps["runVerdicts"], pauseOnRead?: number, failOnRead?: number }} o */
function fakes(o = {}) {
  const heads = [...(o.heads ?? [HEAD, HEAD])];
  const log = { saved: /** @type {{ issue: string, rec: CommentsRecord }[]} */ ([]), removed: 0, reads: 0, runs: 0, snapshots: 0, sent: /** @type {import("../../lib/types.js").OutMsg[]} */ ([]), verdictCalls: 0, pause: /** @type {{ since: string } | null} */ (null), tick: /** @type {(() => void) | null} */ (null), cleared: 0 }; // prettier-ignore
  /** @type {Deps} */
  const d = {
    projectDir: "/proj",
    run: async () => ((log.runs += 1), { code: 0, stdout: "", stderr: "" }),
    readPause: () => log.pause,
    every: (ms, fn) => {
      assert.equal(ms, PAUSE_CHECK_MS);
      log.tick = fn;
      return () => void (log.cleared += 1);
    },
    readPrComments: async () => {
      log.reads += 1;
      if (log.reads === o.pauseOnRead) log.pause = { since: "noon" };
      if (log.reads === o.failOnRead) return { ok: false, message: "GitHub could not be read." };
      const head = heads.shift() ?? HEAD;
      return { ok: true, codeDir: "/code", prs: o.prs ?? [{ pr: 7, head, comments: [comment(1), comment(2, true)] }] }; // prettier-ignore
    },
    snapshotPr: async () => ((log.snapshots += 1), o.snapshot ?? { ok: true, dir: "/tmp/snap", remove: async () => void (log.removed += 1) }), // prettier-ignore
    runVerdicts:
      o.runVerdicts ??
      (async (a) => {
        log.verdictCalls += 1;
        assert.equal(a.dir, "/tmp/snap");
        return o.verdicts ?? a.comments.map((_c, i) => ({ fresh: `valid: f${i + 1}`, codex: `valid: c${i + 1}`, inCode: "present", fix: `fix ${i + 1}` })); // prettier-ignore
      }),
    writeComments: (issue, rec) => (log.saved.push({ issue: String(issue), rec }), as({ state: {}, list: [] })), // prettier-ignore
    now: () => NOW,
    send: (m) => void log.sent.push(m),
  };
  return { d, log };
}

/** The one saved record. @param {{ saved: { rec: CommentsRecord }[] }} log */
const savedRec = (log) => {
  const s = log.saved[0];
  assert.ok(s, "a table was saved");
  return s.rec;
};

void test("two PR comments give one row per comment with both verdicts, saved, and the list returned", async () => {
  const { d, log } = fakes();
  const text = await prComments({ issue: 165 }, d);
  assert.equal(log.saved.length, 1);
  const issue = log.saved[0]?.issue;
  const rec = savedRec(log);
  assert.equal(issue, "165");
  assert.deepEqual(rec.prs, [{ pr: 7, head: HEAD }]);
  assert.equal(rec.at, NOW);
  assert.deepEqual(rec.rows[0], { pr: 7, commentId: "C1", threadId: "TH1", bodySha: "sha1", author: "alice", path: "src/f1.js", line: 1, excerpt: "comment 1 second line", onPr: "unresolved", inCode: "present", fresh: "valid: f1", codex: "valid: c1", fix: "fix 1" }); // prettier-ignore
  assert.equal(rec.rows[1]?.onPr, "unresolved, outdated");
  assert.equal(rec.rows.length, 2);
  assert.equal(text, prCommentsText(rec), "the answer is the saved table as a list");
  assert.equal(log.removed, 1, "snapshot removed");
  assert.equal(log.sent[0]?.type, "tasks");
});

void test("the head moved during the run: refused, nothing saved, snapshot removed", async () => {
  const { d, log } = fakes({ heads: [HEAD, "b".repeat(40)] });
  const text = await prComments({ issue: 165 }, d);
  assert.match(text, /changed during the review; call again/);
  assert.equal(log.saved.length, 0);
  assert.equal(log.removed, 1);
});

void test("a refused snapshot refuses the tool with its message and saves nothing", async () => {
  const { d, log } = fakes({ snapshot: { ok: false, message: "the fetched head is not the PR head." } }); // prettier-ignore
  const text = await prComments({ issue: 165 }, d);
  assert.match(text, /refused: the fetched head is not the PR head\./);
  assert.equal(log.saved.length, 0);
  assert.equal(log.verdictCalls, 0);
});

void test("no open pull request: the answer says so and an empty table is saved", async () => {
  const { d, log } = fakes({ prs: [] });
  const text = await prComments({ issue: 165 }, d);
  assert.match(text, /No open pull request found for #165/);
  assert.deepEqual(savedRec(log), { at: NOW, prs: [], rows: [] });
  assert.equal(log.verdictCalls, 0);
});

void test("an open PR with no unresolved comment saves an empty table with its head", async () => {
  const { d, log } = fakes({ prs: [{ pr: 9, head: HEAD, comments: [] }] });
  await prComments({ issue: 165 }, d);
  assert.deepEqual(savedRec(log), { at: NOW, prs: [{ pr: 9, head: HEAD }], rows: [] });
});

void test("a reviewer's missing block makes that row incomplete by name", async () => {
  const verdicts = [
    { fresh: "valid: a", codex: "valid: b", inCode: "present", fix: "x" },
    { fresh: "valid: a", codex: "", inCode: "present", fix: "y", incomplete: "Codex: no valid block T2" }, // prettier-ignore
  ];
  const { d, log } = fakes({ verdicts });
  const text = await prComments({ issue: 165 }, d);
  const rows = savedRec(log).rows;
  assert.equal(rows[0]?.incomplete, undefined);
  assert.equal(rows[1]?.incomplete, "Codex: no valid block T2");
  assert.equal(text, prCommentsText(savedRec(log)));
});

void test("a verdict's reviewer (Codex off) is saved on its row; a Codex row has none (#272)", async () => {
  const verdicts = [
    { fresh: "valid: a", codex: "", inCode: "present", fix: "x", incomplete: "Claude reviewer: m: aborted", reviewer: "Claude reviewer" }, // prettier-ignore
    { fresh: "valid: a", codex: "valid: b", inCode: "present", fix: "y" },
  ];
  const { d, log } = fakes({ verdicts });
  await prComments({ issue: 165 }, d);
  const rows = savedRec(log).rows;
  assert.equal(rows[0]?.reviewer, "Claude reviewer");
  assert.equal(rows[1] && "reviewer" in rows[1], false);
});

/** @param {string} text */
const assertPaused = (text) => {
  assert.match(text, /^pr_comments refused: the owner's pause is on since noon/);
  assert.match(text, /Nothing was saved; call pr_comments again after the owner's "continue"\./);
};

void test("pause before any read: nothing is called, nothing saved, the answer says paused", async () => {
  const { d, log } = fakes();
  log.pause = { since: "noon" };
  assertPaused(await prComments({ issue: 165 }, d));
  assert.deepEqual([log.reads, log.runs, log.snapshots, log.verdictCalls], [0, 0, 0, 0]);
  assert.equal(log.saved.length, 0);
  assert.equal(log.sent.length, 0, "board unchanged");
});

void test("pause after batch 1 of 3: the other batches never run, nothing saved", async () => {
  const big = (/** @type {number} */ n) => ({ ...comment(n), body: "x".repeat(40_000) });
  const calls = { fresh: 0, codex: 0 };
  /** @type {ReturnType<typeof fakes>["log"] | null} */ let shared = null;
  const { d, log } = fakes({
    prs: [{ pr: 7, head: HEAD, comments: [big(1), big(2), big(3)] }],
    runVerdicts: (a) =>
      runVerdicts({ ...a, deps: { ...a.deps, readFile: () => null,
        fresh: async () => ((calls.fresh += 1), { ok: true, text: "" }),
        codex: async () => ((calls.codex += 1), shared && (shared.pause = { since: "noon" }), { ok: true, text: "" }) } }), // prettier-ignore
  });
  shared = log;
  assertPaused(await prComments({ issue: 165 }, d));
  assert.deepEqual(calls, { fresh: 1, codex: 1 });
  assert.equal(log.saved.length, 0);
  assert.equal(log.removed, 1);
  assert.equal(log.cleared, 1);
});

void test("pause during the runs: both reviewers' signal aborted, nothing saved, snapshot removed, timer stopped", async () => {
  /** @type {AbortSignal[]} */ const signals = [];
  /** @type {(v: unknown) => void} */ let bothCalled = () => {};
  const called = new Promise((res) => {
    bothCalled = res;
  });
  /** @param {AbortSignal | undefined} signal @returns {Promise<{ ok: false, reason: string }>} */
  const pending = (signal) => {
    assert.ok(signal);
    signals.push(signal);
    if (signals.length === 2) bothCalled(undefined);
    return new Promise((res) => {
      signal.addEventListener("abort", () => {
        res({ ok: false, reason: "aborted" });
      });
    });
  };
  const { d, log } = fakes({
    runVerdicts: (a) =>
      runVerdicts({ ...a, deps: { ...a.deps, readFile: () => null, fresh: async (x) => pending(x.signal), codex: async (_p, _d, s) => pending(s) } }), // prettier-ignore
  });
  const answer = prComments({ issue: 165 }, d);
  await called;
  assert.deepEqual(
    signals.map((s) => s.aborted),
    [false, false],
  );
  log.pause = { since: "noon" };
  assert.ok(log.tick);
  log.tick();
  assertPaused(await answer);
  assert.deepEqual(
    signals.map((s) => s.aborted),
    [true, true],
  );
  assert.equal(log.saved.length, 0);
  assert.equal(log.removed, 1);
  assert.equal(log.cleared, 1);
});

void test("pause after the runs, before the save: nothing saved", async () => {
  const { d, log } = fakes({ pauseOnRead: 2 });
  assertPaused(await prComments({ issue: 165 }, d));
  assert.equal(log.verdictCalls, 1);
  assert.equal(log.saved.length, 0);
});

void test("pause during the second read that finds a moved head: the pause answer, not the moved one", async () => {
  const { d, log } = fakes({ pauseOnRead: 2, heads: [HEAD, "b".repeat(40)] });
  assertPaused(await prComments({ issue: 165 }, d));
  assert.equal(log.saved.length, 0);
});

void test("pause during a first read that fails: the pause answer, nothing judged", async () => {
  const { d, log } = fakes({ pauseOnRead: 1, failOnRead: 1 });
  assertPaused(await prComments({ issue: 165 }, d));
  assert.equal(log.snapshots, 0);
  assert.equal(log.saved.length, 0);
});

void test("no pause: the timer is stopped and the table saved", async () => {
  const { d, log } = fakes();
  await prComments({ issue: 165 }, d);
  assert.equal(log.cleared, 1);
  assert.equal(log.saved.length, 1);
});

void test("pause during the snapshot: the snapshot is told to stop, the answer is the pause answer, nothing saved", async () => {
  const { d, log } = fakes();
  d.snapshotPr = async (a) => {
    log.snapshots += 1;
    assert.equal(a.stopped?.(), false);
    log.pause = { since: "noon" };
    assert.equal(a.stopped?.(), true, "the pause watch reaches the snapshot");
    return { ok: false, message: "PR #7: stopped (paused)" };
  };
  assertPaused(await prComments({ issue: 165 }, d));
  assert.equal(log.verdictCalls, 0);
  assert.equal(log.saved.length, 0);
});
