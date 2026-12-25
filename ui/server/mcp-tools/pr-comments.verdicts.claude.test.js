// #272 slice 2 (fold F1): with Codex off, the Claude reviewer gives Codex's comment verdict and the
// fresh agent runs on Opus: Fable + Opus normally, Opus + Opus when Fable has no credits, each
// verdict naming its model; any other Claude failure is a failure naming the model, never a
// verdict. With Codex on, Claude is never called. One fake SDK run answers by model; no model runs.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-verdicts-claude-"));
const V = await import("./pr-comments.verdicts.js");
const { runClaudeReview } = await import("../integrations/claude-reviewer/run.js");
const { sdkModel } = await import("../../lib/sdk-model.js");

/** @typedef {NonNullable<NonNullable<Parameters<typeof runClaudeReview>[1]>["fresh"]>} Sdk */
/** @typedef {Parameters<Sdk>[0]} SdkInput */

beforeEach(() => {
  process.env.CODEX_ENABLED = "false";
});

const FABLE = "claude-fable-5-2";
const OPUS = sdkModel("opus");
const LIMIT = "the fresh agent ended with an error: Fable 5 requires usage credits";

/** @param {number} n */
const comment = (n) => ({ pr: 7, commentId: `C${n}`, threadId: `TH${n}`, author: "alice", path: `src/f${n}.js`, line: n, outdated: false, body: "b", bodySha: `s${n}` }); // prettier-ignore
/** One valid block per T number in `prompt`. @param {string} prompt */
const answer = (prompt) =>
  [...prompt.matchAll(/^T(\d+): /gm)].map((m) => `=== T${m[1]} ===\nverdict: valid — ok\nin code: present\nfix: none\n`).join(""); // prettier-ignore

/** A fake SDK run answering by model: `fable` is the Fable answer (ok, or a failure reason).
 * @param {SdkInput[]} calls @param {{ fable?: string, opus?: string }} [fail] @returns {Sdk} */
const sdk =
  (calls, fail = {}) =>
  async (input) => {
    calls.push(input);
    const why = input.model === "fable" ? fail.fable : fail.opus;
    if (why === LIMIT)
      return { ok: false, reason: why, sdkError: "Fable 5 requires usage credits" };
    if (why) return { ok: false, reason: why };
    return { ok: true, text: answer(input.prompt), model: input.model === "fable" ? FABLE : OPUS };
  };

/** The verdicts of two comments with Codex off, both slots on the fake SDK.
 * @param {SdkInput[]} calls @param {{ fable?: string, opus?: string }} [fail] */
function codexOff(calls, fail) {
  const run = sdk(calls, fail);
  return V.runVerdicts({
    comments: [comment(1), comment(2)],
    dir: "/snap",
    deps: {
      readFile: () => null,
      fresh: (input) => run(input),
      claude: (input) => runClaudeReview(input, { fresh: run }),
      codex: async () => assert.fail("Codex must not run when it is off"),
    },
  });
}

void test("Codex off: the Claude reviewer (Fable) and the fresh agent (Opus) give both verdicts, each naming its model", async () => {
  /** @type {SdkInput[]} */
  const calls = [];
  const v = await codexOff(calls);
  assert.deepEqual(calls.map((c) => [c.model, c.deadlineMs]).sort(), [
    ["fable", 20 * 60_000],
    ["opus", 20 * 60_000],
  ]);
  for (const r of v) {
    assert.equal(r.fresh, `valid: ok (Claude ${OPUS})`);
    assert.equal(r.codex, `valid: ok (Claude ${FABLE})`);
    assert.equal(r.reviewer, V.CLAUDE_REVIEWER);
    assert.equal(r.incomplete, undefined, "both verdicts: the comments gate is satisfied");
  }
});

void test("Codex off, Fable has no credits: both verdicts come from Opus and say so", async () => {
  /** @type {SdkInput[]} */
  const calls = [];
  const v = await codexOff(calls, { fable: LIMIT });
  assert.deepEqual(calls.map((c) => c.model).sort(), ["fable", "opus", "opus"]);
  for (const r of v) {
    assert.equal(r.fresh, `valid: ok (Claude ${OPUS})`);
    assert.equal(r.codex, `valid: ok (Claude ${OPUS})`);
    assert.equal(r.incomplete, undefined, "both verdicts: the comments gate is satisfied");
  }
});

void test("Codex off, any other Claude failure: no verdict, a failure naming the model", async () => {
  const v = await codexOff([], { fable: "the run was aborted", opus: "timed out after 20 min" });
  for (const r of v) {
    assert.equal(r.fresh, "");
    assert.equal(r.codex, "");
    assert.equal(r.incomplete, `fresh agent: ${OPUS}: timed out after 20 min; ${V.CLAUDE_REVIEWER}: ${sdkModel("fable")}: the run was aborted`); // prettier-ignore
    assert.equal(r.reviewer, V.CLAUDE_REVIEWER, "a failed Claude run still names its reviewer");
  }
});

void test("Codex on: Codex gives its verdict, Claude is never called, nothing names a model", async () => {
  process.env.CODEX_ENABLED = "true";
  /** @type {SdkInput[]} */
  const seen = [];
  const v = await V.runVerdicts({
    comments: [comment(1)],
    dir: "/snap",
    deps: {
      readFile: () => null,
      fresh: async (input) => (seen.push(/** @type {SdkInput} */ (input)), { ok: true, text: answer(input.prompt) }), // prettier-ignore
      claude: async () => assert.fail("Claude must not run when Codex is on"),
      codex: async (prompt) => ({ ok: true, text: answer(prompt) }),
    },
  });
  assert.equal(seen[0]?.model, undefined, "the fresh agent keeps its default model");
  assert.deepEqual(v[0], {
    fresh: "valid: ok",
    codex: "valid: ok",
    inCode: "present",
    fix: "none",
  });
});
