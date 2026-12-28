// #272 slice 1: the one review switch point. Codex on: the companion runs as before and Claude
// never does. Codex off: the design attack runs the Claude reviewer (an injected fake, no model
// run), its findings are saved with the reviewer, and the issue moves from Design to Plan; the
// Codex-only kinds still answer "Codex is off".
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const TMP = testTempDir("xeno-reviewer-");
const STUB = path.join(TMP, "stub-companion.mjs");
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = TMP;
process.env.CODEX_ENABLED = "true";
process.env.CODEX_COMPANION = STUB;
const { makeCodexTool } = await import("./codex-tool.js");
const { reviewBlocked, reviewerFor } = await import("./reviewer.js");
const { PROJECT_DIR } = await import("../core/config.js");
const S = await import("./design-tool-test-support.js");
const { readTasks, writeFlowRecord } = await import("../features/tasks/tasks-store.js");
const { findOpenFlow } = await import("../features/tasks/flow-task.js");
const { approve, checkDesign } = await import("../features/tasks/design-record.js");
const { installRecorder, recorded, ARGV_FILE } = S.codexRig({ tmp: TMP, stub: STUB, makeCodexTool, projectDir: PROJECT_DIR }); // prettier-ignore

/** @typedef {import("./reviewer.js").ClaudeRunner} ClaudeRunner */
/** @typedef {Parameters<ClaudeRunner>[0]} ClaudeInput */

beforeEach(() => {
  process.env.CODEX_ENABLED = "true";
});

const NONE = "TOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)";

/** An issue at Design with an approved one-slice Design. @param {number} issue */
async function approvedAt(issue) {
  await S.atDesign(issue);
  const { design, error } = checkDesign({ lines: S.LINES, slices: S.SLICES.slice(0, 1) });
  assert.ok(design, error);
  const a = writeFlowRecord(issue, (f) => approve(f, design, { slices: { 1: "approve" } }, "2026-12-25T10:00:00Z")); // prettier-ignore
  assert.ok("state" in a, "error" in a ? a.error : "");
}

/** Run the design attack of `issue` through the codex tool with `claude` injected.
 * @param {number} issue @param {ClaudeRunner} claude @returns {Promise<string>} */
async function attack(issue, claude) {
  const t = makeCodexTool(() => {}, { claude });
  const input = { kind: /** @type {const} */ ("adversarial-review"), issue, base: undefined, scope: undefined, focus: undefined, cwd: undefined, effort: undefined, only: undefined, businessRules: undefined }; // prettier-ignore
  const res = await t.handler(input, {});
  return /** @type {{ content: { text?: string }[] }} */ (res).content[0]?.text ?? "";
}

/** A fake Claude reviewer that records its calls. @param {Awaited<ReturnType<ClaudeRunner>>} answer
 * @param {ClaudeInput[]} calls @returns {ClaudeRunner} */
const fakeClaude = (answer, calls) => async (input) => (calls.push(input), answer);

/** The saved attack of `issue`. @param {number} issue */
const savedAttack = (issue) => findOpenFlow(readTasks(), String(issue))?.flow?.attack;

void test("who reviews: Codex when on; Claude for the design attack, the PR review and the audit when off", () => {
  for (const mode of ["design", "review", "adversarial-review", "audit", "pr-review"]) assert.equal(reviewerFor(mode), "codex", mode); // prettier-ignore
  process.env.CODEX_ENABLED = "false";
  for (const mode of ["design", "pr-review", "audit"]) {
    assert.equal(reviewerFor(mode), "claude", mode);
    assert.equal(reviewBlocked(mode), null, `${mode}: Claude needs no setup`);
  }
  for (const mode of ["review", "adversarial-review"]) {
    assert.equal(reviewerFor(mode), "codex", mode);
    assert.match(String(reviewBlocked(mode)), /Codex is off/, mode);
  }
});

void test("Codex off: Claude attacks the Design, the attack is saved with the reviewer, Design → Plan is accepted", async () => {
  await approvedAt(801);
  process.env.CODEX_ENABLED = "false";
  installRecorder({ status: "completed", rawOutput: NONE });
  /** @type {ClaudeInput[]} */
  const calls = [];
  const text = await attack(801, fakeClaude({ ok: true, text: NONE, model: "claude-fable-5-2" }, calls)); // prettier-ignore
  assert.ok(!existsSync(ARGV_FILE), "Codex never spawned");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.cwd, PROJECT_DIR);
  assert.ok(calls[0]?.prompt.startsWith("You are attacking a DESIGN"), "the prompt Codex gets");
  assert.match(text, /^reviewer: Claude claude-fable-5-2 \(Codex is off\)$/m);
  assert.match(text, /saved for #801: 0 findings/);
  assert.equal(savedAttack(801)?.reviewer, "Claude claude-fable-5-2");
  await S.moveTo(801, "plan");
  assert.equal(findOpenFlow(readTasks(), "801")?.flow?.at, "plan");
});

void test("Codex off and the Claude run fails: a Claude failure text, NOT saved, no Codex spawn", async () => {
  await approvedAt(802);
  process.env.CODEX_ENABLED = "false";
  installRecorder({ status: "completed", rawOutput: NONE });
  const text = await attack(802, fakeClaude({ ok: false, reason: "fable: timed out after 40 min", model: "fable" }, [])); // prettier-ignore
  assert.ok(!existsSync(ARGV_FILE), "no fallback to Codex");
  assert.match(text, /^Claude review did not complete: the Claude reviewer \(fable\) did not complete: fable: timed out/); // prettier-ignore
  assert.match(text, /design attack NOT saved for #802: the Claude reviewer failed\./);
  assert.equal(savedAttack(802), undefined);
});

/** Run an audit through the codex tool with `claude` injected. @param {ClaudeRunner} claude
 * @param {import("./reviewer.js").Send} [send] the feed @returns {Promise<string>} */
async function audit(claude, send = () => {}) {
  const t = makeCodexTool(send, { claude });
  const input = { kind: /** @type {const} */ ("audit"), issue: undefined, base: undefined, scope: undefined, focus: undefined, cwd: undefined, effort: undefined, only: "the fix for finding 2", businessRules: undefined }; // prettier-ignore
  const res = await t.handler(input, {});
  return /** @type {{ content: { text?: string }[] }} */ (res).content[0]?.text ?? "";
}

void test("Codex off: Claude runs the audit with the audit prompt in the project; the receipt names it, Codex never spawns", async () => {
  process.env.CODEX_ENABLED = "false";
  installRecorder({ status: "completed", rawOutput: NONE });
  /** @type {ClaudeInput[]} */
  const calls = [];
  const text = await audit(fakeClaude({ ok: true, text: NONE, model: "claude-opus-5-5" }, calls));
  assert.ok(!existsSync(ARGV_FILE), "Codex never spawned");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.cwd, PROJECT_DIR);
  assert.match(calls[0]?.prompt ?? "", /the fix for finding 2/, "the audit's restrictive scope rides along"); // prettier-ignore
  assert.match(text, /^reviewer: Claude claude-opus-5-5 \(Codex is off\)$/m);
  assert.doesNotMatch(text, /Codex is off\.|BROKEN TOOL/);
});

void test("the feed row names who reviewed: Claude: Reviewer when Codex is off, Codex: Reviewer when on", async () => {
  const { agentLabel } = await import("../../lib/agent-label.js");
  /** Each run's feed agent ids. @param {string} enabled */
  const ids = async (enabled) => {
    process.env.CODEX_ENABLED = enabled;
    installRecorder({ status: "completed", rawOutput: NONE });
    /** @type {import("../../lib/types.js").OutMsg[]} */
    const msgs = [];
    await audit(fakeClaude({ ok: true, text: NONE, model: "m1" }, []), (m) => void msgs.push(m));
    return [...new Set(msgs.flatMap((m) => (m.type === "extAgent" ? [agentLabel(String(m.agentId))] : [])))]; // prettier-ignore
  };
  assert.deepEqual(await ids("false"), ["Claude: Reviewer"]);
  assert.deepEqual(await ids("true"), ["Codex: Reviewer"]);
});

void test("Codex off: each beat of the Claude run is a progress line in the feed, naming the model (F15)", async () => {
  process.env.CODEX_ENABLED = "false";
  installRecorder({ status: "completed", rawOutput: NONE });
  /** @type {import("../../lib/types.js").OutMsg[]} */
  const msgs = [];
  /** @type {ClaudeRunner} */
  const beating = async (input) => {
    input.onBeat?.({ model: "claude-fable-5-2", seconds: 20 });
    input.onBeat?.({ model: "claude-opus-5-6", seconds: 40 });
    return { ok: true, text: NONE, model: "claude-opus-5-6" };
  };
  await audit(beating, (m) => void msgs.push(m));
  const lines = msgs.flatMap((m) => (m.type === "extAgent" && m.phase === "progress" ? [`${String(m.agentId)} ${String(m.text)}`] : [])); // prettier-ignore
  assert.equal(lines.length, 2, lines.join("\n"));
  assert.match(lines[0] ?? "", /^claude-reviewer .*… 20s \(Claude claude-fable-5-2\)$/);
  assert.match(lines[1] ?? "", /^claude-reviewer .*… 40s \(Claude claude-opus-5-6\)$/);
});

void test("Codex on: the audit runs the companion, Claude is never called", async () => {
  installRecorder({ status: "completed", rawOutput: NONE });
  /** @type {ClaudeInput[]} */
  const calls = [];
  const text = await audit(fakeClaude({ ok: true, text: NONE, model: "x" }, calls));
  assert.equal(calls.length, 0);
  assert.equal(recorded()[0], "task", "the companion's task verb ran");
  assert.doesNotMatch(text, /^reviewer:/m);
});

void test("Codex on: the companion runs as before, Claude is never called, no reviewer is saved", async () => {
  await approvedAt(803);
  installRecorder({ status: "completed", rawOutput: NONE });
  /** @type {ClaudeInput[]} */
  const calls = [];
  const text = await attack(803, fakeClaude({ ok: true, text: NONE, model: "x" }, calls));
  assert.equal(calls.length, 0);
  assert.equal(recorded()[0], "task", "the companion's task verb ran");
  assert.doesNotMatch(text, /^reviewer:/m);
  const saved = savedAttack(803);
  assert.ok(saved, "saved");
  assert.equal("reviewer" in saved, false);
});
