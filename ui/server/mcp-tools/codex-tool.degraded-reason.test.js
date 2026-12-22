// A DEGRADED receipt names the reason from the run's Codex log (#233): audit and pr-review (and
// the Publish text, prReviewReceipt) read it; review and adversarial-review leave no log and say
// no reason recorded. CODEX_HOME is a temp folder with a sample log: the real one is never read.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const TMP = mkdtempSync(path.join(tmpdir(), "xeno-codex-reason-"));
const STUB = path.join(TMP, "stub-companion.mjs");
const HOME = path.join(TMP, "codex-home");
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = TMP;
process.env.CODEX_ENABLED = "true";
process.env.CODEX_COMPANION = STUB;
process.env.CODEX_HOME = HOME;
const { makeCodexTool, runPrReview } = await import("./codex-tool.js");

const THREAD = "01a28c5c-823d-72d0-9c1a-1ff43da9c69f";
const LIMIT = "You've hit your usage limit. Try again at Dec 19th, 2026 4:12 AM.";
const REASON = `reason: ${JSON.stringify(LIMIT)}`;
const NONE = "reason: no reason recorded in a Codex log";
const WORKTREE = path.join(TMP, "lane");
mkdirSync(WORKTREE, { recursive: true });
const day = path.join(HOME, "sessions", "2026", "12", "18");
mkdirSync(day, { recursive: true });
writeFileSync(
  path.join(day, `rollout-2026-12-18T23-33-22-${THREAD}.jsonl`),
  [
    JSON.stringify({ type: "event_msg", payload: { type: "task_started" } }),
    JSON.stringify({ type: "event_msg", payload: { type: "task_complete", error: { message: LIMIT } } }), // prettier-ignore
  ].join("\n"),
);

/** The stub prints `payload` (with THREAD as its thread) and exits 1. @param {object} payload */
function installStub(payload) {
  writeFileSync(
    STUB,
    `process.stdout.write(${JSON.stringify(JSON.stringify({ threadId: THREAD, ...payload }))});\n` +
      `process.exitCode = 1;\n`,
    "utf8",
  );
}

/** One codex tool call. @param {Record<string, unknown>} input
 * @param {Parameters<typeof makeCodexTool>[1]} [deps] @returns {Promise<string>} */
async function codex(input, deps) {
  const blank = { kind: undefined, base: undefined, scope: undefined, focus: undefined, cwd: undefined, effort: undefined, design: undefined, only: undefined, issue: undefined, businessRules: undefined }; // prettier-ignore
  const res = await makeCodexTool(() => undefined, deps).handler({ ...blank, ...input }, {});
  return /** @type {{ content: { text?: string }[] }} */ (res).content[0]?.text ?? "";
}

/** gh that reads the pull request and is never asked to comment. */
const gh = (/** @type {string[]} */ args) =>
  args[1] === "view"
    ? { code: 0, stdout: JSON.stringify({ number: 7, headRefOid: "c".repeat(40), baseRefOid: "d".repeat(40) }), stderr: "" } // prettier-ignore
    : { code: 1, stdout: "", stderr: "not expected" };

beforeEach(() => {
  process.env.CODEX_ENABLED = "true";
});

test("a DEGRADED audit names the reason from the Codex log", async () => {
  installStub({ status: "completed", rawOutput: "half" });
  const text = await codex({ kind: "audit" });
  assert.match(text, /^DEGRADED — the Codex companion exited 1\./);
  assert.ok(text.includes(`\n${REASON}\n`), text);
});

test("a DEGRADED pr-review and its Publish text name the reason", async () => {
  installStub({ status: "completed", rawOutput: "half" });
  const out = await runPrReview({ issue: 159, cwd: WORKTREE }, () => undefined, { gh });
  assert.ok(out.receipt.includes(`\n${REASON}\n`), out.receipt);
  assert.equal(
    out.text,
    `No receipt was posted on PR #7 and #159 did not move: the run is DEGRADED (exit 1), ${REASON}. The merge stays denied.`,
  );
});

test("a DEGRADED direct pr-review says the reason once, never no reason recorded", async () => {
  installStub({ status: "completed", rawOutput: "half" });
  const text = await codex({ kind: "pr-review", issue: "159", cwd: WORKTREE }, { gh });
  assert.ok(text.includes(`\n${REASON}\n`), text);
  assert.ok(text.includes(`DEGRADED (exit 1), ${REASON}.`), text);
  assert.ok(!text.includes(NONE), text);
});

test("a DEGRADED review and adversarial-review say no reason recorded", async () => {
  installStub({ target: { label: "t" }, codex: { status: 1, stdout: "half", stderr: "" } });
  for (const kind of ["review", "adversarial-review"]) {
    const text = await codex({ kind });
    assert.match(text, /^DEGRADED — /);
    assert.ok(text.includes(`\n${NONE}\n`), `${kind}: ${text}`);
    assert.ok(!text.includes(LIMIT), `${kind} reads no log`);
  }
});
