// The design attack through the codex tool (#110, #124): the design tests moved here from
// codex-tool.test.js, and the one-slice sentence. The stub, `run`, the recorder and the rest come
// from design-tool-test-support.js (codexRig); a flow task with an approved Design is
// seeded with the same support (atDesign) and the real design record.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  readFileSync,
  existsSync,
  mkdirSync,
  chmodSync,
  writeFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const TMP = mkdtempSync(path.join(tmpdir(), "xeno-codex-design-"));
const STUB = path.join(TMP, "stub-companion.mjs");
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = TMP;
process.env.CODEX_ENABLED = "true";
process.env.CODEX_COMPANION = STUB;
const { makeCodexTool } = await import("./codex-tool.js");
const { PROJECT_DIR } = await import("../core/config.js");
const { ONE_SLICE_NOTE } = await import("./codex-prompts.js");
const S = await import("./design-tool-test-support.js");
const { writeFlowRecord } = await import("../features/tasks/tasks-store.js");
const { approve, checkDesign } = await import("../features/tasks/design-record.js");
const { run, makeSend, parked, installRecorder, recorded, ARGV_FILE, TASK_HEAD } = S.codexRig({
  tmp: TMP,
  stub: STUB,
  makeCodexTool,
  projectDir: PROJECT_DIR,
});

beforeEach(() => {
  process.env.CODEX_ENABLED = "true";
});

test("design: rides the task verb with the design rubric, never a review flag", async () => {
  installRecorder({ status: "completed", rawOutput: "TOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)" });
  await run(
    { kind: "adversarial-review", design: "Add a cache.", base: "main", scope: "branch" },
    makeSend().send,
  );
  const argv = recorded();
  assert.deepEqual(argv.slice(0, 6), TASK_HEAD, "exact verb and flags");
  assert.equal(argv.length, 7, "the prompt is ONE argv string");
  for (const f of ["--write", "--background", "--base", "--scope"])
    assert.ok(!argv.includes(f), `no ${f}`);
  const prompt = String(argv[6]);
  assert.ok(prompt.startsWith("You are attacking a DESIGN"), "the rubric opens the prompt");
  assert.match(prompt, /verify every fact it states/);
  assert.match(prompt, /Never write, edit or create any file/);
  assert.match(prompt, /\[P0\] data loss, a security hole/, "the shared ladder");
  assert.match(prompt, /TOTAL: <n> findings/, "the shared trailer");
  assert.ok(!prompt.includes("You are auditing code"), "not the audit opening");
});

test("design: the text arrives byte-for-byte — multibyte, quotes, newlines, leading dash", async () => {
  installRecorder({ status: "completed", rawOutput: "ok" });
  const design = `-x --write first line\nçãé 漢字 🚀 "double" 'single' \`tick\`\n\n  -- end\\n\n  \n`;
  await run({ kind: "adversarial-review", design }, makeSend().send);
  const prompt = String(recorded()[6]);
  assert.ok(prompt.includes(`--- DESIGN ---\n${design}\n--- END DESIGN ---`), "design intact");
});

test("design: focus is appended; receipt and park come from the audit's prose path", async () => {
  const prose =
    '## [P1] Cache never expires\n- where: design: "keep forever"\n\nTOTAL: 1 findings (0 P0, 1 P1, 0 P2, 0 P3)';
  installRecorder({ status: "completed", threadId: "th_d", rawOutput: prose });
  const text = await run(
    { kind: "adversarial-review", design: "keep forever", focus: "expiry" },
    makeSend().send,
  );
  assert.match(
    String(recorded()[6]),
    /Weight these areas first, but attack the whole design: expiry\./,
  );
  assert.match(text, /^TOTAL: 1 findings \(0 P0, 1 P1, 0 P2, 0 P3\)$/m, "TOTAL headline");
  assert.match(text, /Cache never expires/);
  assert.ok(!/verdict:/.test(text), "not the structured receipt");
  const file = String(/full review: (.+)$/m.exec(text)?.[1]);
  assert.match(file, /-design\.md$/);
  assert.match(readFileSync(file, "utf8"), /Cache never expires/);
});

test("design: over 64 KB in UTF-8 bytes is refused before any spawn; 64 KB exactly runs", async () => {
  installRecorder({ status: "completed", rawOutput: "ok" });
  const before = parked().length;
  const { send, msgs } = makeSend();
  // "é" is 2 bytes: 32769 chars = 65538 bytes — under the limit in chars, over it in bytes.
  const text = await run({ kind: "adversarial-review", design: "é".repeat(32769) }, send);
  assert.match(
    text,
    /design is 65538 bytes; the limit is 65536 bytes \(64 KB\)\. Nothing was run\./,
  );
  assert.ok(!existsSync(ARGV_FILE), "no spawn");
  assert.equal(msgs.length, 0, "no feed rows");
  assert.equal(parked().length, before, "no park file");

  await run({ kind: "adversarial-review", design: "é".repeat(32768) }, makeSend().send);
  assert.ok(existsSync(ARGV_FILE), "exactly 65536 bytes is allowed");
});

test("design: design + focus are bounded together — a small design with a huge focus is refused", async () => {
  installRecorder({ status: "completed", rawOutput: "ok" });
  const before = parked().length;
  const { send, msgs } = makeSend();
  const text = await run(
    { kind: "adversarial-review", design: "x", focus: "x".repeat(500000) },
    send,
  );
  assert.equal(
    text,
    "design + focus is 500001 bytes (design 1, focus 500000); the limit is 65536 bytes " +
      "(64 KB) for both together. Nothing was run. Shorten the design text or the focus, or " +
      "attack it in parts.",
  );
  assert.ok(!existsSync(ARGV_FILE), "no spawn");
  assert.equal(msgs.length, 0, "no feed rows");
  assert.equal(parked().length, before, "no park file");
});

// ── the one-slice sentence (#110) ─────────────────────────────────────────────────────────────
/** Attack the approved Design of `issue` (at Design, `n` approved slices) and return the prompt.
 * @param {number} issue @param {number} n @param {{ withIssue?: boolean }} [o] */
async function promptFor(issue, n, { withIssue = true } = {}) {
  await S.atDesign(issue);
  const slices = S.SLICES.slice(0, n);
  const checked = checkDesign({ lines: S.LINES, slices });
  assert.ok(checked.design, checked.error);
  const design = checked.design;
  /** @type {Record<number, "approve">} */
  const votes = Object.fromEntries(slices.map((_, i) => [i + 1, /** @type {const} */ ("approve")]));
  const a = writeFlowRecord(issue, (f) =>
    approve(f, design, { slices: votes }, "2026-11-28T10:00:00Z"),
  );
  assert.ok("state" in a, "error" in a ? a.error : "");
  installRecorder({ status: "completed", rawOutput: "TOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)" });
  await run(
    { kind: "adversarial-review", design: "Add a cache.", ...(withIssue ? { issue } : {}) },
    makeSend().send,
  );
  return String(recorded()[6]);
}

test("one-slice approved Design: the prompt carries the small-change sentence right before the design", async () => {
  const prompt = await promptFor(601, 1);
  assert.ok(
    prompt.includes(`${ONE_SLICE_NOTE}\n--- DESIGN ---\n`),
    "note directly before the marker",
  );
});

test("two-slice approved Design: no sentence, the rest of the prompt is the one-slice prompt", async () => {
  const one = await promptFor(602, 1);
  const two = await promptFor(603, 2);
  assert.ok(!two.includes(ONE_SLICE_NOTE), "no sentence");
  assert.equal(
    two,
    one
      .split("\n")
      .filter((l) => l !== ONE_SLICE_NOTE)
      .join("\n"),
  );
});

test("no issue: no sentence, even for a one-slice Design", async () => {
  const prompt = await promptFor(604, 1, { withIssue: false });
  assert.ok(!prompt.includes(ONE_SLICE_NOTE), "no sentence");
});

// ── a design attack that stops early says NOT saved (#115 R9) ─────────────────────────────────
/** An issue at Design with an approved one-slice Design, so the attack is allowed to start.
 * @param {number} issue */
async function approvedAt(issue) {
  await S.atDesign(issue);
  const checked = checkDesign({ lines: S.LINES, slices: S.SLICES.slice(0, 1) });
  assert.ok(checked.design, checked.error);
  const design = checked.design;
  const a = writeFlowRecord(issue, (f) =>
    approve(f, design, { slices: { 1: "approve" } }, "2026-11-28T10:00:00Z"),
  );
  assert.ok("state" in a, "error" in a ? a.error : "");
}

const DENIED = path.join(TMP, "denied-dir");
/** The four early stops: set the world up, return the extra tool input and the reason named.
 * @type {Record<string, { reason: string, setup: () => void, cwd?: string }>} */
const STOPS = {
  off: {
    reason: "Codex is not available",
    setup: () => {
      process.env.CODEX_ENABLED = "false";
    },
  },
  tree: { reason: "the folder to review is wrong", setup: () => {}, cwd: "no/such/dir" },
  crash: {
    // A folder that exists but cannot be entered: spawn fails with EACCES, runCompanion rejects.
    reason: "Codex crashed",
    setup: () => {
      mkdirSync(DENIED, { recursive: true });
      chmodSync(DENIED, 0o000);
      installRecorder({ status: "completed", rawOutput: "ok" });
    },
    cwd: DENIED,
  },
  nojson: {
    reason: "Codex returned no result",
    setup: () => {
      writeFileSync(STUB, 'process.stdout.write("not json");\n', "utf8");
    },
  },
};

/** Run a design attack in one early-stop world. @param {keyof typeof STOPS} name
 * @param {number | undefined} issue @returns {Promise<string>} */
async function stopped(name, issue) {
  const stop = STOPS[name];
  assert.ok(stop);
  process.env.CODEX_ENABLED = "true";
  stop.setup();
  try {
    return await run(
      {
        kind: "adversarial-review",
        design: "Add a cache.",
        ...(stop.cwd ? { cwd: stop.cwd } : {}),
        ...(issue ? { issue } : {}),
      },
      makeSend().send,
    );
  } finally {
    if (existsSync(DENIED)) chmodSync(DENIED, 0o755);
  }
}

for (const [i, name] of /** @type {const} */ (["off", "tree", "crash", "nojson"]).entries()) {
  test(`early stop (${name}) with an issue: the receipt ends with the NOT saved line and the reason`, async () => {
    const issue = 610 + i;
    await approvedAt(issue);
    const text = await stopped(name, issue);
    const last = text.trimEnd().split("\n").pop();
    assert.equal(
      last,
      `design attack NOT saved for #${issue}: ${STOPS[name]?.reason}. Run it again once fixed.`,
    );
  });
}

test("early stops without an issue: no NOT saved line", async () => {
  for (const name of /** @type {const} */ (["off", "tree", "crash", "nojson"])) {
    const text = await stopped(name, undefined);
    assert.ok(text.length > 0, `${name}: still answers`);
    assert.doesNotMatch(text, /NOT saved/, name);
  }
});

// ── a throw after the pin (parking fails) still says NOT saved and frees the pin (#115 P2) ──────
const CODEX_DIR = path.join(TMP, ".xenomoon", "codex");
/** Run a design attack while `.xenomoon/codex` is a regular file, so parking the review throws.
 * @param {number | undefined} issue @returns {Promise<{ text: string, msgs: unknown[] }>} */
async function parkFails(issue) {
  installRecorder({ status: "completed", rawOutput: "TOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)" });
  const moved = existsSync(CODEX_DIR);
  if (moved) renameSync(CODEX_DIR, `${CODEX_DIR}.bak`);
  writeFileSync(CODEX_DIR, "not a folder", "utf8");
  try {
    const { send, msgs } = makeSend();
    const text = await run(
      { kind: "adversarial-review", design: "Add a cache.", ...(issue ? { issue } : {}) },
      send,
    );
    return { text, msgs };
  } finally {
    rmSync(CODEX_DIR, { force: true });
    if (moved) renameSync(`${CODEX_DIR}.bak`, CODEX_DIR);
  }
}

test("parking throws with an issue: NOT saved line with the error, done relayed, pin released", async () => {
  await approvedAt(620);
  const { text, msgs } = await parkFails(620);
  const last = String(text.trimEnd().split("\n").pop());
  assert.match(
    last,
    /^design attack NOT saved for #620: the run failed: .+\. Run it again once fixed\.$/,
  );
  assert.match(text, /^Codex review did not complete: /);
  assert.ok(JSON.stringify(msgs).includes('"done"'), "the done relay is sent");
  const again = await parkFails(620);
  assert.doesNotMatch(again.text, /already running/i, "the pin was released");
  assert.match(again.text, /NOT saved for #620: the run failed/);
});

test("parking throws without an issue: the failure text, no NOT saved line", async () => {
  const { text } = await parkFails(undefined);
  assert.match(text, /^Codex review did not complete: /);
  assert.doesNotMatch(text, /NOT saved/);
});
