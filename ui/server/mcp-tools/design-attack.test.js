// The design attack's link to the board (#113, plan row 6): the Codex tool, called with
// kind:"adversarial-review" + issue, checks BEFORE the run that the result can be saved, attacks
// the approved Design read from the board (#235) and saves the findings on the issue's flow task
// AFTER a good run. Everything goes through the
// tool handler with a STUB companion (no Codex CLI, no network); a refusal is asserted as the
// text, the stub never spawned, and the tasks file byte-for-byte unchanged.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { testTempDir } from "../../lib/test-temp-dir.js";

const TMP = testTempDir("xeno-design-attack-");
const STUB = path.join(TMP, "stub-companion.mjs");
const SPAWNS = path.join(TMP, "spawns.txt");
// The last argv string of the stub's run: a design attack's prompt.
const ARGV = path.join(TMP, "argv-last.txt");
const TASKS = path.join(TMP, ".xenomoon", "tasks.json");
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = TMP;
process.env.CODEX_ENABLED = "true";
process.env.CODEX_COMPANION = STUB;
// A failed run reads its Codex log (#233): a temp folder, never the real one.
const CODEX_HOME = path.join(TMP, "codex-home");
process.env.CODEX_HOME = CODEX_HOME;
const { makeCodexTool } = await import("./codex-tool.js");
const { makeTaskTool } = await import("./task-tool.js");
const { saveDesignAttack, notSavedLine, designAttackNote } = await import("./design-attack.js");
const store = await import("../features/tasks/tasks-store.js");
const { approve, checkDesign } = await import("../features/tasks/design-record.js");
const { REFUSAL } = await import("../features/tasks/flow-task.js");

const TWO =
  'Checked every claim in the design.\n\n## [P0] Approval is stored before the owner answers\n- where: a.js:1\n- what: w\n- why: y\n- fix: f\n\n## [P2] Slice numbers are not checked\n- where: design: "x"\n- what: w\n- why: y\n- fix: f\n\nTOTAL: 2 findings (1 P0, 0 P1, 1 P2, 0 P3)\n';
const ZERO =
  "Nothing found: I checked every claim the design makes.\n\nTOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)\n";
/** Three findings marked by side: F1 tech, F2 business, F3 tech. */
const MIXED =
  '## [P1][tech] Cache has no bound\n- where: design: "cache"\n\n## [P2][business] Refund rule missing?\n- where: design: "refund"\n\n## [P3][tech] Log line unclear\n- where: a.js:2\n\nTOTAL: 3 findings (0 P0, 1 P1, 1 P2, 1 P3)\n';
const ONLY_BUSINESS =
  '## [P2][business] Who approves a refund?\n- where: design: "refund"\n\nTOTAL: 1 findings (0 P0, 0 P1, 1 P2, 0 P3)\n';
// #214: a finding-like heading that is no block is refused; a wrong TOTAL alone only warns.
const BAD = TWO.split("\n\n## [P2]")[0] + "\n\n### [P1] Deep\n\nTOTAL: 1 finding (1 P0, 0 P1, 0 P2, 0 P3)\n"; // prettier-ignore
const MISCOUNTED = TWO.replace("TOTAL: 2 findings (1 P0, 0 P1, 1 P2, 0 P3)", "TOTAL: 1 finding (1 P0, 0 P1, 0 P2, 0 P3)"); // prettier-ignore

/** Install the stub: it counts its spawns in SPAWNS and prints the payload. One spawn per run.
 * @param {string} rawOutput @param {number} [exitCode] @param {number} [delayMs] waits before printing
 * @param {string} [threadId] the run's thread, whose Codex log names a failure's reason (#233) */
function installStub(rawOutput, exitCode = 0, delayMs = 0, threadId = undefined) {
  writeFileSync(
    STUB,
    `import { appendFileSync, writeFileSync } from "node:fs";\n` +
      `appendFileSync(${JSON.stringify(SPAWNS)}, "x");\n` +
      `writeFileSync(${JSON.stringify(ARGV)}, String(process.argv.at(-1)));\n` +
      `await new Promise((r) => setTimeout(r, ${delayMs}));\n` +
      `process.stdout.write(${JSON.stringify(JSON.stringify({ status: "completed", rawOutput, threadId }))});\n` +
      `process.exit(${exitCode});\n`,
    "utf8",
  );
}

/** A stub that prints no JSON (the BROKEN TOOL path) and counts its spawn. */
function installBrokenStub() {
  writeFileSync(
    STUB,
    `import { appendFileSync } from "node:fs";\n` +
      `appendFileSync(${JSON.stringify(SPAWNS)}, "x");\n` +
      `process.stdout.write("not json");\nprocess.exit(1);\n`,
    "utf8",
  );
}
const spawns = () => (existsSync(SPAWNS) ? readFileSync(SPAWNS, "utf8").length : 0);

beforeEach(() => {
  rmSync(path.join(TMP, ".xenomoon"), { recursive: true, force: true });
  rmSync(SPAWNS, { force: true });
  process.env.CODEX_ENABLED = "true";
  installStub(TWO);
});

/** @param {unknown} r @returns {string} */
const textOf = (r) => /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";

/** One Codex tool call; optional keys are spread in because the SDK keeps them required.
 * @param {{ kind?: "review" | "adversarial-review", issue?: string | number, businessRules?: string }} input */
async function codex(input) {
  const t = makeCodexTool(() => undefined);
  const res = await t.handler(
    {
      kind: undefined,
      base: undefined,
      scope: undefined,
      focus: undefined,
      cwd: undefined,
      effort: undefined,
      only: undefined,
      issue: undefined,
      businessRules: undefined,
      ...input,
    },
    {},
  );
  return textOf(res);
}

const tasks = makeTaskTool(() => undefined);
/** Move an issue with op flow. @param {number} issue @param {"direction" | "design" | "waiting-owner"} [to] */
async function flow(issue, to) {
  const out = textOf(
    await tasks.handler(
      {
        op: "flow",
        issue,
        to,
        title: undefined,
        owner: undefined,
        note: undefined,
        tasks: undefined,
        id: undefined,
        status: undefined,
        _by: "main",
        _agentId: undefined,
        slice: undefined,
        red: undefined,
        tag: undefined,
        waitsFor: undefined,
        confirmed: undefined,
        why: "The owner must choose.",
        package: undefined,
        adopt: undefined,
        accept: undefined,
        records: undefined,
        repo: undefined,
        route: undefined,
        request: undefined,
        nextIssue: undefined,
        persistent: undefined,
      },
      {},
    ),
  );
  assert.doesNotMatch(out, REFUSAL, out);
}

/** An approved Design on the issue. @param {number} issue @param {string} [at] */
function approveDesign(issue, at = "2026-11-28T10:00:00Z") {
  const checked = checkDesign({
    lines: {
      ui: "no change",
      api: "no change",
      server: "one function",
      db: "no change",
      external: "no change",
      deploy: "no change",
      test: "unit test: existing a.test.js. For this change, prove it works with npm test",
      notDelivered: "none",
    },
    slices: [{ title: "First", text: "do one" }],
  });
  assert.ok(checked.design, checked.error);
  const design = checked.design;
  const res = store.writeFlowRecord(issue, (f) =>
    approve(f, design, { slices: { 1: "approve" } }, at),
  );
  assert.ok("state" in res, "error" in res ? res.error : "");
}

/** The flow of the issue's task, from the board. */
const flowOf = () => store.readTasks().find((x) => x.kind === "flow")?.flow;

/** A refusal: the text, the stub never spawned, the file unchanged.
 * @param {Parameters<typeof codex>[0]} input @param {RegExp} re */
async function assertRefused(input, re) {
  const before = existsSync(TASKS) ? readFileSync(TASKS, "utf8") : null;
  const out = await codex(input);
  assert.match(out, re);
  assert.match(out, /Nothing was run\.[^\n]*$/);
  assert.equal(spawns(), 0, "the runner was not called");
  assert.equal(existsSync(TASKS) ? readFileSync(TASKS, "utf8") : null, before);
}

/** @type {Parameters<typeof codex>[0]} */
const ATTACK = { kind: "adversarial-review", issue: 84 };

test("before the run: an issue with no open flow task is refused", async () => {
  await assertRefused(ATTACK, /#84 has no open flow task/);
});

test("before the run: an issue at another step is refused", async () => {
  await flow(84, "direction");
  await assertRefused(ATTACK, /#84 is at "direction", not "design"/);
});

test("before the run: an issue already attacked is refused with the count", async () => {
  await flow(84, "design");
  approveDesign(84);
  assert.match(await codex(ATTACK), /saved for #84: 2 findings/);
  rmSync(SPAWNS, { force: true });
  await assertRefused(ATTACK, /already attacked \(2 findings\)/);
});

test("before the run: an issue without an approved Design names what to do: design it first (#235)", async () => {
  await flow(84, "design");
  await assertRefused(
    ATTACK,
    /^#84 has no approved Design: show the Design to the owner with `mcp__ui__design` first and get the approval, then attack it\. Nothing was run\.$/,
  );
});

test("before the run: issue on kind review is refused, naming the kinds that read it", async () => {
  await assertRefused(
    { kind: "review", issue: 84 },
    new RegExp(
      'issue is read only by a design attack \\(kind:"adversarial-review" with issue\\), by ' +
        'kind:"pr-review" and by kind:"audit"\\. Nothing was run\\. Call again with one of ' +
        "those kinds, or without issue\\.",
    ),
  );
});

test("the attack prompt holds the approved Design from the board, not a text the caller sends (#235)", async () => {
  await flow(84, "design");
  approveDesign(84);
  const t = makeCodexTool(() => undefined);
  // A stale caller still sending the removed field: the handler never reads it.
  const stale = /** @type {Parameters<typeof t.handler>[0]} */ (
    /** @type {unknown} */ ({ ...ATTACK, design: "PLACEHOLDER CALLER TEXT" })
  );
  await t.handler(stale, {});
  const prompt = readFileSync(ARGV, "utf8");
  assert.doesNotMatch(prompt, /PLACEHOLDER CALLER TEXT/);
  const tag = prompt.match(/^--- DESIGN ([0-9a-f]{12}) ---$/m)?.[1];
  assert.ok(tag, "the design block");
  const block = prompt.split(`--- DESIGN ${tag} ---\n`)[1]?.split(`\n--- END DESIGN ${tag} ---`)[0];
  assert.match(String(block), /^## 🔬 DESIGN — #84$/m, "the Design comment's text");
  assert.match(String(block), /\*\*Server:\*\* one function/);
  assert.match(String(block), /\*\*First\*\*: do one/);
});

test("the schema has no design field: the SDK's parse drops a stale caller's design (#235)", () => {
  const shape = makeCodexTool(() => undefined).inputSchema;
  assert.equal("design" in shape, false);
  const parsed = z.object(shape).parse({ kind: "adversarial-review", issue: 84, design: "x" });
  assert.deepEqual(parsed, { kind: "adversarial-review", issue: 84 });
});

test("after the run: two findings are saved with ids, severities, empty answers and the file", async () => {
  await flow(84, "design");
  approveDesign(84);
  const out = await codex(ATTACK);
  assert.match(out, /^saved for #84: 2 findings \(1 P0, 0 P1, 1 P2, 0 P3\)\./m);
  const file = String(/full review: (.+)$/m.exec(out)?.[1]);
  const attack = flowOf()?.attack;
  assert.deepEqual(
    attack?.findings.map((f) => [f.id, f.severity]),
    [
      ["F1", "P0"],
      ["F2", "P2"],
    ],
  );
  assert.deepEqual(attack?.answers, {});
  assert.equal(attack?.file, file);
  assert.equal(spawns(), 1);
});

test("after the run: zero findings saves an empty attack, not 'not saved'", async () => {
  installStub(ZERO);
  await flow(84, "design");
  approveDesign(84);
  const out = await codex(ATTACK);
  assert.match(out, /saved for #84: 0 findings/);
  assert.doesNotMatch(out, /NOT saved/);
  assert.doesNotMatch(out, /Dispatch|senior-analyst|product-owner|op "drop"/, "no dispatch line");
  assert.deepEqual(flowOf()?.attack?.findings, []);
});

test("after the run: a text the parser refuses saves nothing and names the parked file", async () => {
  installStub(BAD);
  await flow(84, "design");
  approveDesign(84);
  const out = await codex(ATTACK);
  assert.match(out, /design attack NOT saved for #84/);
  const file = String(/full review: (.+)$/m.exec(out)?.[1]);
  assert.ok(out.includes(`Full text: ${file}`), "the note names the parked file");
  assert.equal(flowOf()?.attack, undefined);
});

test("after the run: a TOTAL line that disagrees with the blocks saves the blocks and names the warning", async () => {
  installStub(MISCOUNTED);
  await flow(84, "design");
  approveDesign(84);
  const out = await codex(ATTACK);
  assert.match(out, /^saved for #84: 2 findings \(1 P0, 0 P1, 1 P2, 0 P3\)\. Warning: the TOTAL line "TOTAL: 1 finding/m); // prettier-ignore
  assert.equal(flowOf()?.attack?.findings.length, 2);
});

test("after the run: a degraded run (non-zero exit) saves nothing and says NOT saved", async () => {
  installStub(TWO, 2);
  await flow(84, "design");
  approveDesign(84);
  const out = await codex(ATTACK);
  assert.match(out, /design attack NOT saved for #84: the run is DEGRADED \(exit 2\)/);
  assert.equal(flowOf()?.attack, undefined);
});

test("after the run: a degraded design attack names the reason from its Codex log (#233)", async () => {
  const thread = "01a28c5c-823d-72d0-9c1a-1ff43da9c69f";
  const day = path.join(CODEX_HOME, "sessions", "2026", "12", "18");
  mkdirSync(day, { recursive: true });
  const end = { type: "event_msg", payload: { type: "task_complete", error: { message: "You've hit your usage limit. Try again at 4:12 AM." } } }; // prettier-ignore
  writeFileSync(path.join(day, `rollout-2026-12-18T23-33-22-${thread}.jsonl`), JSON.stringify(end));
  installStub(TWO, 2, 0, thread);
  await flow(84, "design");
  approveDesign(84);
  const out = await codex(ATTACK);
  assert.match(out, /^reason: "You've hit your usage limit\. Try again at 4:12 AM\."$/m);
});

test("adversarial-review without issue is a code review: the review verb, no Design, nothing saved (#235)", async () => {
  await flow(84, "design");
  approveDesign(84);
  for (const input of /** @type {const} */ ([
    { kind: "adversarial-review" },
    { kind: "adversarial-review", issue: " " },
  ])) {
    rmSync(SPAWNS, { force: true });
    const out = await codex(input);
    assert.doesNotMatch(out, /saved for|NOT saved|needs issue/, JSON.stringify(input));
    assert.equal(spawns(), 1, "the review ran");
    assert.equal(readFileSync(ARGV, "utf8"), "--json", "the review's argv, no attack prompt");
  }
  assert.equal(flowOf()?.attack, undefined, "nothing saved");
});

test("businessRules without issue is refused for every kind; nothing spawns (#235)", async () => {
  for (const kind of /** @type {const} */ (["review", "adversarial-review"]))
    await assertRefused(
      { kind, businessRules: "a rule" },
      new RegExp(
        `^businessRules is read only by a design attack \\(kind:"adversarial-review" with issue\\); ` +
          `this call is kind:"${kind}"\\. Nothing was run\\. Call again with ` +
          'kind:"adversarial-review" and issue, or without businessRules\\.$',
      ),
    );
});

test("nothing else changes: kind review without issue is unaffected", async () => {
  const out = await codex({ kind: "review" });
  assert.doesNotMatch(out, /saved for|NOT saved|needs issue/);
  assert.equal(spawns(), 1, "the review ran");
  assert.equal(existsSync(TASKS), false);
});

// ── the reply names the two dispatches (#123, Tech design line 4) ─────────────────────────────
const TECH_LINE =
  /^- tech findings (.+) → the senior-analyst: keep or drop each of them with mcp__ui__design, op "drop"/m;
const BUSINESS_LINE =
  /^- business findings (.+) → the product-owner: keep or drop each of them with mcp__ui__design, op "drop"/m;

/** A design attack on #84 at Design with an approved Design, the stub printing `raw`.
 * @param {string} raw */
async function attackWith(raw) {
  installStub(raw);
  await flow(84, "design");
  approveDesign(84);
  return codex(ATTACK);
}

test("after the run: the reply lists the ids per side and names both dispatches, started together", async () => {
  const out = await attackWith(MIXED);
  assert.match(out, /^saved for #84: 3 findings \(0 P0, 1 P1, 1 P2, 1 P3\)\.$/m);
  assert.match(out, /^tech: F1, F3 · business: F2$/m);
  assert.match(out, /all started at the same time by the orchestrator/);
  assert.equal(TECH_LINE.exec(out)?.[1], "F1, F3");
  assert.equal(BUSINESS_LINE.exec(out)?.[1], "F2");
});

test("after the run: only tech findings (no mark counts as tech) → no product-owner line", async () => {
  const out = await attackWith(TWO);
  assert.match(out, /^tech: F1, F2$/m);
  assert.equal(TECH_LINE.exec(out)?.[1], "F1, F2");
  assert.doesNotMatch(out, /business|product-owner/);
});

test("after the run: only business findings → no senior-analyst line", async () => {
  const out = await attackWith(ONLY_BUSINESS);
  assert.match(out, /^business: F1$/m);
  assert.equal(BUSINESS_LINE.exec(out)?.[1], "F1");
  assert.doesNotMatch(out, /tech|senior-analyst/);
});

test("saveDesignAttack: an issue that left Design after the check saves nothing and the note carries the error", async () => {
  await flow(84, "design");
  approveDesign(84);
  await flow(84, "waiting-owner");
  const before = readFileSync(TASKS, "utf8");
  const note = saveDesignAttack(84, TWO, "/x/parked.md", "2026-11-28T11:00:00Z");
  assert.match(note, /design attack NOT saved for #84: attack refused: #84 is at "waiting-owner"/);
  assert.ok(note.includes("Full text: /x/parked.md"));
  assert.equal(readFileSync(TASKS, "utf8"), before);
});

/** The id of the issue's open flow task. */
const flowTaskId = () => store.readTasks().find((x) => x.kind === "flow")?.id;

test("pinned: the flow task replaced while Codex ran saves nothing, and the note names the parked file", async () => {
  installStub(TWO, 0, 400);
  await flow(84, "design");
  approveDesign(84);
  const first = flowTaskId();
  const running = codex(ATTACK);
  // The owner removed the flow task (another task stays, so the new one gets a new id; ids are
  // max+1, flow-task.js nextId). Design B is approved at the SAME time: only the id differs.
  writeFileSync(TASKS, '[{"id":"t7","title":"other","owner":"agent","status":"done"}]\n');
  await flow(84, "design");
  approveDesign(84);
  assert.notEqual(flowTaskId(), first, "a new flow task");
  const out = await running;
  assert.match(out, /design attack NOT saved for #84: the Design of #84 changed while Codex ran/);
  const file = String(/full review: (.+)$/m.exec(out)?.[1]);
  assert.ok(out.includes(`parked at ${file}`), "the note names the parked file");
  assert.match(out, /run the attack again on the present Design/);
  assert.equal(flowOf()?.attack, undefined, "nothing saved on the new task");
});

test("pinned: a new approval while Codex ran (same task) saves nothing", async () => {
  installStub(TWO, 0, 400);
  await flow(84, "design");
  approveDesign(84);
  const running = codex(ATTACK);
  approveDesign(84, "2026-11-28T10:30:00Z");
  const out = await running;
  assert.match(out, /design attack NOT saved for #84: the Design of #84 changed while Codex ran/);
  assert.equal(flowOf()?.attack, undefined);
});

test("pinned: a Design changed while the Claude reviewer ran names that reviewer, not Codex (#272)", async () => {
  await flow(84, "design");
  approveDesign(84);
  const pin = /** @type {import("./design-attack.js").AttackPin} */ ({
    key: "84",
    taskId: "no-such-task",
    approvedAt: "",
    slices: 0,
    design: "",
  });
  const note = saveDesignAttack(84, TWO, "/x/parked.md", "2026-11-28T11:00:00Z", pin, "Claude m1");
  assert.match(note, /the Design of #84 changed while Claude m1 ran/);
});

test("in flight: a second attack on the same issue is refused while one runs; the runner runs once", async () => {
  installStub(TWO, 0, 400);
  await flow(84, "design");
  approveDesign(84);
  const running = codex(ATTACK);
  const second = await codex(ATTACK);
  assert.match(second, /a design attack on #84 is already running\. Nothing was run\./);
  assert.match(await running, /saved for #84: 2 findings/);
  assert.equal(spawns(), 1, "the runner was called once in total");
});

test("in flight: the guard is released after a run that fails, so a later attack starts", async () => {
  installBrokenStub();
  await flow(84, "design");
  approveDesign(84);
  assert.match(await codex(ATTACK), /BROKEN TOOL/);
  installStub(TWO);
  assert.match(await codex(ATTACK), /saved for #84: 2 findings/);
  assert.equal(spawns(), 2);
});

// ── the NOT saved sentence (#115 R9) ──────────────────────────────────────────────────────────
test("notSavedLine: a design pin gets the exact sentence; no pin or a refusal string gets nothing", () => {
  const pin = /** @type {import("./design-attack.js").AttackPin} */ ({
    key: "84",
    taskId: "t",
    approvedAt: "2026-11-28T10:00:00Z",
    slices: 1,
  });
  assert.equal(
    notSavedLine(pin, "Codex crashed"),
    "design attack NOT saved for #84: Codex crashed. Run it again once fixed.",
  );
  assert.equal(notSavedLine(null, "Codex crashed"), "");
  assert.equal(notSavedLine("a refusal text", "Codex crashed"), "");
});

test("designAttackNote: a degraded run (exit 2) is the NOT saved line with the common ending", () => {
  const pin = /** @type {import("./design-attack.js").AttackPin} */ ({
    key: "84",
    taskId: "t",
    approvedAt: "2026-11-28T10:00:00Z",
    slices: 1,
  });
  assert.equal(
    designAttackNote("design", pin, 2, "text", "/p/f.md"),
    "design attack NOT saved for #84: the run is DEGRADED (exit 2), not evidence. Full text: /p/f.md. Run it again once fixed.",
  );
});
