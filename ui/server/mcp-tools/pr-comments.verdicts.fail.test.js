// #165 slice 2: a verdict counts only from a successful run (Codex not DEGRADED, fresh agent
// subtype success, inside its deadline), and the comments go in batches of <= 64 KB per prompt.
// Both reviewers are fakes; the deadline is an injected timer, nothing sleeps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-verdicts-fail-"));
process.env.CODEX_ENABLED = "true";
const V = await import("./pr-comments.verdicts.js");
const { runFreshAgent } = await import("../integrations/fresh-agent/run.js");

/** @typedef {Parameters<typeof V.runVerdicts>[0]["deps"]} Deps */
/** @typedef {NonNullable<Parameters<typeof runFreshAgent>[0]["query"]>} Query */

/** @param {number} n @param {string} body */
const comment = (n, body) => ({ pr: 7, commentId: `C${n}`, threadId: `TH${n}`, author: "alice", path: `src/f${n}.js`, line: n, outdated: false, body, bodySha: `s${n}` }); // prettier-ignore
/** @param {number} n @param {string} why */
const block = (n, why) => `=== T${n} ===\nverdict: valid — ${why}\nin code: present\nfix: none\n`;
/** A reviewer's answer: one block per T number in its prompt, its sentence naming the comment's path.
 * @param {string} prompt */
const answer = (prompt) =>
  [...prompt.matchAll(/^T(\d+): (\S+):/gm)].map((m) => block(Number(m[1]), m[2] ?? "")).join("");
const bytes = (/** @type {string} */ s) => Buffer.byteLength(s, "utf8");

void test("Codex exit 1 with valid blocks: all its comments incomplete, the fresh verdicts kept", async () => {
  const comments = [comment(1, "a"), comment(2, "b")];
  const stdout = JSON.stringify({ rawOutput: block(1, "x") + block(2, "y") });
  const v = await V.runVerdicts({
    comments,
    dir: "/snap",
    deps: {
      readFile: () => null,
      fresh: async ({ prompt }) => ({ ok: true, text: answer(prompt) }),
      codex: async () => V.codexAnswer({ code: 1, stdout }),
    },
  });
  assert.deepEqual(
    v.map((r) => [r.fresh, r.codex, r.incomplete]),
    [
      ["valid: src/f1.js", "", "Codex: the run failed (exit 1)"],
      ["valid: src/f2.js", "", "Codex: the run failed (exit 1)"],
    ],
  );
});

void test("a DEGRADED Codex run counts nothing; a clean one with the same output counts", () => {
  const stdout = JSON.stringify({ rawOutput: block(1, "x") });
  assert.deepEqual(V.codexAnswer({ code: 2, stdout }), { ok: false, reason: "the run failed (exit 2)" }); // prettier-ignore
  assert.deepEqual(V.codexAnswer({ code: 0, stdout }), { ok: true, text: block(1, "x").trim() });
  assert.deepEqual(V.codexAnswer({ code: 0, stdout: "{}" }), { ok: false, reason: "the run returned no text" }); // prettier-ignore
});

void test("a fresh agent past its deadline is aborted: its comments incomplete, Codex kept", async () => {
  /** @type {{ deadlineMs?: number, maxTurns?: number }} */
  const seen = {};
  /** @type {AbortController | undefined} */
  let inner;
  /** @type {(() => void) | undefined} */
  let fire;
  const query = /** @type {Query} */ (
    /** @type {unknown} */ (
      (/** @type {{ options: { abortController?: AbortController } }} */ { options }) => {
        inner = options.abortController;
        return (async function* () {
          yield { type: "assistant" };
          fire?.(); // the 20 min pass here, on the fake timer
          if (!inner?.signal.aborted) yield { type: "result", subtype: "success", result: block(1, "late") }; // prettier-ignore
          throw new Error("aborted");
        })();
      }
    )
  );
  /** @type {Deps} */
  const deps = {
    readFile: () => null,
    fresh: (input) => {
      Object.assign(seen, { deadlineMs: input.deadlineMs, maxTurns: input.maxTurns });
      return runFreshAgent({ ...input, query, setTimer: (fn) => ((fire = fn), () => {}) });
    },
    codex: async (prompt) => ({ ok: true, text: answer(prompt) }),
  };
  const v = await V.runVerdicts({ comments: [comment(1, "a")], dir: "/snap", deps });
  assert.deepEqual(seen, { deadlineMs: 20 * 60_000, maxTurns: V.FRESH_MAX_TURNS });
  assert.equal(V.FRESH_DEADLINE_MS, 20 * 60_000);
  assert.equal(inner?.signal.aborted, true, "the SDK run was aborted");
  assert.deepEqual(v[0], { fresh: "", codex: "valid: src/f1.js", inCode: "Codex: present", fix: "none", incomplete: "fresh agent: timed out after 20 min" }); // prettier-ignore
});

/** Run the verdicts with recording fakes. @param {ReturnType<typeof comment>[]} comments
 * @param {string | null} [claudeMd] */
async function recorded(comments, claudeMd = null) {
  /** @type {{ fresh: string[], codex: string[] }} */
  const prompts = { fresh: [], codex: [] };
  const v = await V.runVerdicts({
    comments,
    dir: "/snap",
    deps: {
      readFile: (f) => (f.endsWith(`${path.sep}CLAUDE.md`) && !f.includes(".claude") ? claudeMd : null), // prettier-ignore
      fresh: async ({ prompt }) => (prompts.fresh.push(prompt), { ok: true, text: answer(prompt) }),
      codex: async (prompt) => (prompts.codex.push(prompt), { ok: true, text: answer(prompt) }),
    },
  });
  return { v, prompts };
}

void test("comments over the budget go in 3 batches: each prompt <= 64 KB, results in order", async () => {
  const comments = [1, 2, 3, 4, 5].map((n) => comment(n, `${n}`.repeat(25_000)));
  const { v, prompts } = await recorded(comments, "Use npm test.\n".repeat(100));
  assert.equal(prompts.fresh.length, 3);
  assert.equal(prompts.codex.length, 3);
  for (const p of [...prompts.fresh, ...prompts.codex]) assert.ok(bytes(p) <= 64 * 1024, `${bytes(p)} bytes`); // prettier-ignore
  assert.deepEqual(prompts.codex.map((p) => [...p.matchAll(/^T(\d+):/gm)].map((m) => m[1])), [["1", "2"], ["3", "4"], ["5"]]); // prettier-ignore
  assert.deepEqual(
    v.map((r) => r.fresh),
    [1, 2, 3, 4, 5].map((n) => `valid: src/f${n}.js`),
  );
  assert.deepEqual(
    v.map((r) => r.codex),
    [1, 2, 3, 4, 5].map((n) => `valid: src/f${n}.js`),
  );
  assert.ok(v.every((r) => r.incomplete === undefined));
});

void test("one oversized comment goes alone, its body cut with the mark, within the budget", async () => {
  const comments = [comment(1, "small"), comment(2, "é".repeat(80_000)), comment(3, "tiny")];
  const { v, prompts } = await recorded(comments);
  assert.equal(prompts.codex.length, 3);
  const alone = prompts.codex[1] ?? "";
  assert.deepEqual(
    [...alone.matchAll(/^T(\d+):/gm)].map((m) => m[1]),
    ["2"],
  );
  assert.ok(bytes(alone) <= 64 * 1024 && bytes(alone) > 60 * 1024, `${bytes(alone)} bytes`);
  assert.match(alone, /\n {4}\[cut\]$/);
  assert.deepEqual(v.map((r) => r.codex), ["valid: src/f1.js", "valid: src/f2.js", "valid: src/f3.js"]); // prettier-ignore
});
