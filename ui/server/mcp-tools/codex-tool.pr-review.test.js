// Codex kind "pr-review" (#105): the review of a pull request's diff before the merge. The
// companion is a stub script (CODEX_COMPANION), and gh and the tasks op are fakes handed to
// makeCodexTool, so no Codex run, no gh call and no PR comment ever leaves the test.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const TMP = testTempDir("xeno-codex-pr-");
const STUB = path.join(TMP, "stub-companion.mjs");
const ARGV_FILE = path.join(TMP, "argv.json");
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = TMP;
process.env.CODEX_ENABLED = "true";
process.env.CODEX_COMPANION = STUB;
const { makeCodexTool } = await import("./codex-tool.js");
const { PR_ATTACKS, prReviewPrompt, prReviewStart } = await import("./codex-tool.pr-review.js");
const { NEIGHBOURS_HEADING, NEIGHBOURS_NOTE } = await import("./codex-prompts.js");
const { createHash } = await import("node:crypto");
const { decideMerge, formatReviewReceipt, parseReviewReceipt } =
  await import("../../lib/merge-decision.js");

const HEAD = "a".repeat(40);
const BASE = "b".repeat(40);
const WORKTREE = path.join(TMP, "lane");
mkdirSync(WORKTREE, { recursive: true });

/** One finding block of the audit output shape. @param {string} sev */
const block = (sev) => `## [${sev}] A hole\n- where: app.js:3\n- what: it breaks.\n`;
const P1_PROSE = `${block("P1")}\nTOTAL: 1 findings (0 P0, 1 P1, 0 P2, 0 P3)\n`;
const P2_PROSE = `${block("P2")}\nTOTAL: 1 findings (0 P0, 0 P1, 1 P2, 0 P3)\n`;

/** The stub records its argv and prints `payload` as the companion's JSON, exiting `code`.
 * @param {unknown} payload @param {number} [code] */
function installStub(payload, code = 0) {
  rmSync(ARGV_FILE, { force: true });
  writeFileSync(
    STUB,
    `import { writeFileSync } from "node:fs";\n` +
      `writeFileSync(${JSON.stringify(ARGV_FILE)}, JSON.stringify(process.argv.slice(2)));\n` +
      `process.stdout.write(${JSON.stringify(JSON.stringify(payload))});\n` +
      `process.exitCode = ${code};\n`,
    "utf8",
  );
}

/** @returns {string[]} */
function recordedArgv() {
  const v = /** @type {unknown} */ (JSON.parse(readFileSync(ARGV_FILE, "utf8")));
  return Array.isArray(v) ? v.map(String) : [];
}

/** Fake gh and tasks op, recording every call. */
function fakes() {
  /** @type {{ args: string[], cwd: string, input?: string }[]} */
  const gh = [];
  /** @type {unknown[]} */
  const flow = [];
  return {
    gh,
    flow,
    deps: {
      /** @param {string[]} args @param {{ cwd: string, input?: string }} opts */
      gh: (args, opts) => {
        gh.push({ args, ...opts });
        if (args[1] === "view")
          return {
            code: 0,
            stdout: JSON.stringify({ number: 42, headRefOid: HEAD, baseRefOid: BASE }),
            stderr: "",
          };
        return { code: 0, stdout: "", stderr: "" };
      },
      /** @param {unknown} op */
      flow: async (op) => {
        flow.push(op);
        return "#105 · fix";
      },
    },
  };
}

/** Call the tool. @param {Record<string, unknown>} input
 * @param {{ deps: Parameters<typeof makeCodexTool>[1] }} f */
async function call(input, f) {
  const t = makeCodexTool(() => undefined, f.deps);
  const res = await t.handler(/** @type {any} */ ({ kind: "pr-review", ...input }), {});
  return /** @type {{ content: { text?: string }[] }} */ (res).content[0]?.text ?? "";
}

beforeEach(() => {
  process.env.CODEX_ENABLED = "true";
});

test("pr-review: a P1 posts the fix receipt for the head read before the run and sends the issue to Fix", async () => {
  installStub({ status: "completed", threadId: "th_pr", rawOutput: P1_PROSE });
  // #105 at Publish, the one step a direct pr-review moves from (#217).
  const tasksFile = path.join(TMP, ".xenomoon", "tasks.json");
  mkdirSync(path.dirname(tasksFile), { recursive: true });
  const flowState = { issue: "105", at: "publish", triage: 0, fix: 0, prFix: 0 };
  const task = { id: "t1", title: "#105", owner: "agent", status: "in_progress", kind: "flow", created: "2026-12-19T00:00:00.000Z", flow: flowState }; // prettier-ignore
  writeFileSync(tasksFile, JSON.stringify([task], null, 2) + "\n");
  const f = fakes();
  const text = await call({ issue: 105, cwd: WORKTREE }, f);
  rmSync(tasksFile);

  const expected = formatReviewReceipt({
    sha: HEAD,
    verdict: "fix",
    counts: { p0: 0, p1: 1, p2: 0, p3: 0 },
  });
  assert.deepEqual(
    f.gh.map((c) => c.args),
    [
      ["pr", "view", "--json", "number,headRefOid,baseRefOid"],
      ["pr", "comment", "42", "--body-file", "-"],
    ],
  );
  assert.equal(f.gh[1]?.input, expected, "the comment body is the receipt");
  assert.ok(
    f.gh.every((c) => c.cwd === WORKTREE),
    "gh runs in the reviewed tree",
  );
  assert.deepEqual(parseReviewReceipt(f.gh[1]?.input)?.sha, HEAD);
  assert.deepEqual(f.flow, [{ op: "flow", issue: "105", to: "fix" }]);
  assert.match(text, /verdict fix \(P0 0 · P1 1\)\. #105 goes back to Fix/);
  assert.match(text, /thread: th_pr/, "trace ids stay in the receipt");
});

test("pr-review: no P0/P1 posts a pass receipt and the issue stays at Publish", async () => {
  installStub({ status: "completed", rawOutput: P2_PROSE });
  const f = fakes();
  const text = await call({ issue: "105" }, f);

  const body = f.gh[1]?.input;
  assert.equal(
    body,
    formatReviewReceipt({ sha: HEAD, verdict: "pass", counts: { p0: 0, p1: 0, p2: 1, p3: 0 } }),
  );
  assert.deepEqual(f.flow, [], "no tasks op");
  assert.match(text, /#105 stays at Publish/);
  const merge = decideMerge({ howFar: "merged", headSha: HEAD, comments: [body] });
  assert.equal(merge.allow, true, "the posted receipt lets the merge through, pinned to the head");
});

test("pr-review: the run is the task verb in the tree, over base...head, with the fixed attack list", async () => {
  installStub({ status: "completed", rawOutput: P2_PROSE });
  await call({ issue: 105, cwd: WORKTREE }, fakes());

  const argv = recordedArgv();
  assert.deepEqual(argv.slice(0, 6), ["task", "--cwd", WORKTREE, "--effort", "high", "--json"]);
  const prompt = argv[6] ?? "";
  assert.ok(prompt.includes(`git diff ${BASE}...${HEAD}`), "the diff is base...head");
  assert.match(prompt, /TOTAL: <n> findings/, "the audit ladder and TOTAL line ride along");
  assert.ok(PR_ATTACKS.length > 0 && PR_ATTACKS.length <= 8);
  PR_ATTACKS.forEach((a, i) => {
    assert.ok(prompt.includes(`${i + 1}. ${a}`), `attack ${i + 1}`);
  });
});

test("pr-review: a DEGRADED run posts no receipt and moves nothing; the merge stays denied", async () => {
  installStub({ status: "completed", rawOutput: P1_PROSE }, 1);
  const f = fakes();
  const text = await call({ issue: 105 }, f);

  assert.match(text, /^DEGRADED — /);
  assert.deepEqual(
    f.gh.map((c) => c.args[1]),
    ["view"],
    "no gh pr comment",
  );
  assert.deepEqual(f.flow, [], "no tasks op");
  assert.match(text, /No receipt was posted on PR #42 and #105 did not move/);
  const merge = decideMerge({ howFar: "merged", headSha: HEAD, comments: [] });
  assert.equal(merge.allow ? "allow" : merge.code, "no-review");
});

test("pr-review: Codex off, the Claude reviewer runs (#272); its receipt names it; Codex never spawns", async () => {
  installStub({ status: "completed", rawOutput: P1_PROSE });
  process.env.CODEX_ENABLED = "false";
  const f = fakes();
  const claude = async () => ({ ok: /** @type {const} */ (true), text: P2_PROSE, model: "claude-opus-5-5" }); // prettier-ignore
  const text = await call({ issue: 105 }, { ...f, deps: { ...f.deps, claude } });

  assert.equal(existsSync(ARGV_FILE), false, "Codex never spawned");
  assert.equal(parseReviewReceipt(f.gh[1]?.input)?.reviewer, "Claude claude-opus-5-5");
  assert.match(text, /#105 stays at Publish/);
  assert.deepEqual(f.flow, []);
});

test("pr-review (#275): Codex off, the Claude reviewer's own `## Attack list` between the findings and TOTAL still posts the receipt", async () => {
  process.env.CODEX_ENABLED = "false";
  const prose = `${block("P2")}\n${block("P1")}\n## Attack list\n1. auth\n\nTOTAL: 2 findings (0 P0, 1 P1, 1 P2, 0 P3)\n`; // prettier-ignore
  const f = fakes();
  const claude = async () => ({ ok: /** @type {const} */ (true), text: prose, model: "claude-opus-5-5" }); // prettier-ignore
  await call({ issue: 105 }, { ...f, deps: { ...f.deps, claude } });

  const receipt = parseReviewReceipt(f.gh[1]?.input);
  assert.equal(receipt?.verdict, "fix");
  assert.deepEqual(receipt?.counts, { p0: 0, p1: 1, p2: 1, p3: 0 });
});

// #214: with a block, a wrong TOTAL only warns (codex-tool.pr-recheck.test.js); with none, it must
// be a valid zero, so an incomplete answer is never a pass.
test("pr-review: a wrong TOTAL line and no finding block posts no receipt and moves nothing", async () => {
  installStub({
    status: "completed",
    rawOutput: "Review stopped early.\nTOTAL: review incomplete\n",
  });
  const f = fakes();
  const text = await call({ issue: 105 }, f);

  assert.deepEqual(
    f.gh.map((c) => c.args[1]),
    ["view"],
  );
  assert.deepEqual(f.flow, []);
  assert.match(text, /did not move: the TOTAL line is missing or wrong/);
});

test("pr-review refusals: no issue, or no pull request on the tree's branch, run nothing", async () => {
  installStub({ status: "completed", rawOutput: P1_PROSE });
  const f = fakes();
  assert.match(await call({ cwd: WORKTREE }, f), /a pr-review needs issue/);
  assert.deepEqual(f.gh, [], "refused before gh");
  f.deps.gh = (args, opts) => {
    f.gh.push({ args, ...opts });
    return { code: 1, stdout: "", stderr: "no pull requests found for branch" };
  };
  assert.match(
    await call({ issue: 105, cwd: WORKTREE }, f),
    /could not read the pull request of the branch .*no pull requests found/,
  );
  assert.equal(existsSync(ARGV_FILE), false, "nothing spawned");
  assert.deepEqual(f.flow, []);
});

// ── #155: the epic's other slices and the project size ──────────────────────────────────────
const PIN = { pr: 42, issue: "105", head: HEAD, base: BASE, cwd: WORKTREE };

test("pr-review (#189): a given pr number is the one gh reads; without it gh reads the branch's", () => {
  /** @type {string[][]} */ const asked = [];
  /** @param {string[]} args */
  const gh = (args) => {
    asked.push(args);
    return { code: 0, stdout: JSON.stringify({ number: 12, headRefOid: HEAD, baseRefOid: BASE }), stderr: "" }; // prettier-ignore
  };
  const pin = prReviewStart("pr-review", { issue: 189, pr: 12, head: HEAD }, gh, WORKTREE);
  assert.equal(pin && typeof pin === "object" && "pr" in pin ? pin.pr : 0, 12);
  prReviewStart("pr-review", { issue: 189 }, gh, WORKTREE);
  assert.deepEqual(asked, [
    ["pr", "view", "12", "--json", "number,headRefOid,baseRefOid"],
    ["pr", "view", "--json", "number,headRefOid,baseRefOid"],
  ]);
});

test("#155 no epic, no projectSize: the pr-review prompt is byte-identical to before", () => {
  const sha = (/** @type {string} */ s) => createHash("sha256").update(s).digest("hex");
  const before = "a02d09d4f723410b947416a22454dabd6e856c1ca7ddd3fff7550f59901f5ae3"; // #336: + the test-runs line
  assert.equal(sha(prReviewPrompt(PIN)), before);
  assert.equal(sha(prReviewPrompt(PIN, { neighbours: "", projectSize: "" })), before);
});

test("#155 pr-review: the prompt carries the epic's other slices and the project size", async () => {
  const epics = path.join(TMP, "design", "epics");
  const settings = path.join(TMP, ".xenomoon", "settings.json");
  mkdirSync(epics, { recursive: true });
  mkdirSync(path.dirname(settings), { recursive: true });
  writeFileSync(
    path.join(epics, "e.md"),
    "# Epic: E\n\n## Slices\n\n- [ ] #105 This\n- [ ] #7 Login\n",
  );
  writeFileSync(settings, JSON.stringify({ projectSize: "small" }));
  try {
    installStub({ status: "completed", rawOutput: P2_PROSE });
    await call({ issue: 105 }, fakes());
    const prompt = recordedArgv()[6] ?? "";
    const block = ["Project size: small", NEIGHBOURS_HEADING, "- #7 · Login · unknown"].join("\n");
    assert.match(prompt, /\n--- CONTEXT ([0-9a-f]{12}) ---\n/);
    assert.ok(prompt.includes(`${NEIGHBOURS_NOTE}\n--- CONTEXT `), prompt.slice(-900));
    assert.ok(prompt.includes(`\n${block}\n--- END CONTEXT `), "inside the data markers");
    assert.ok(prompt.indexOf(block) < prompt.indexOf("Attack list."), "before the attack list");
  } finally {
    rmSync(path.join(TMP, "design"), { recursive: true, force: true });
    rmSync(settings, { force: true });
  }
});
