// runPrReview (#159): the pull-request review for a caller that is not the codex tool. It runs
// the same path as kind "pr-review", posts the receipt and returns the outcome, moving nothing.
// The companion is a stub script (CODEX_COMPANION); gh and the tasks op are fakes.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const TMP = testTempDir("xeno-codex-runpr-");
const STUB = path.join(TMP, "stub-companion.mjs");
const RAN = path.join(TMP, "ran");
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = TMP;
process.env.CODEX_ENABLED = "true";
process.env.CODEX_COMPANION = STUB;
const { runPrReview } = await import("./codex-tool.js");
const { formatReviewReceipt, parseReviewReceipt } = await import("../../lib/merge-decision.js");

const HEAD = "c".repeat(40);
const BASE = "d".repeat(40);
const WORKTREE = path.join(TMP, "lane");
mkdirSync(WORKTREE, { recursive: true });

/** @param {string} sev */
const block = (sev) => `## [${sev}] A hole\n- where: app.js:3\n- what: it breaks.\n`;
const P1_PROSE = `${block("P1")}\nTOTAL: 1 findings (0 P0, 1 P1, 0 P2, 0 P3)\n`;
const P2_PROSE = `${block("P2")}\nTOTAL: 1 findings (0 P0, 0 P1, 1 P2, 0 P3)\n`;

/** The stub marks that it ran and prints `payload`, exiting `code`.
 * @param {unknown} payload @param {number} [code] */
function installStub(payload, code = 0) {
  rmSync(RAN, { force: true });
  writeFileSync(
    STUB,
    `import { writeFileSync } from "node:fs";\n` +
      `writeFileSync(${JSON.stringify(RAN)}, "1");\n` +
      `process.stdout.write(${JSON.stringify(JSON.stringify(payload))});\n` +
      `process.exitCode = ${code};\n`,
    "utf8",
  );
}

/** Fake gh (the comment exits `commentCode`) and a tasks op that must never be called.
 * @param {number} [commentCode] */
function fakes(commentCode = 0) {
  /** @type {{ args: string[], cwd: string, input?: string, timeoutMs?: number }[]} */
  const gh = [];
  /** @type {unknown[]} */
  const flow = [];
  const deps = {
    /** @param {string[]} args @param {{ cwd: string, input?: string, timeoutMs?: number }} opts */
    gh: (args, opts) => {
      gh.push({ args, ...opts });
      if (args[1] === "view")
        return {
          code: 0,
          stdout: JSON.stringify({ number: 7, headRefOid: HEAD, baseRefOid: BASE }),
          stderr: "",
        };
      return { code: commentCode, stdout: "", stderr: commentCode ? "HTTP 403" : "" };
    },
    /** Handed in to prove nothing calls it. @param {unknown} op */
    flow: async (op) => {
      flow.push(op);
      return "moved";
    },
  };
  return { gh, flow, deps };
}

beforeEach(() => {
  process.env.CODEX_ENABLED = "true";
});

test("runPrReview: a P1 posts the fix receipt and returns verdict fix, moving nothing", async () => {
  installStub({ status: "completed", threadId: "th_run", rawOutput: P1_PROSE });
  const f = fakes();
  const out = await runPrReview({ issue: 159, cwd: WORKTREE }, () => undefined, f.deps);

  const counts = { p0: 0, p1: 1, p2: 0, p3: 0 };
  assert.equal(f.gh[1]?.input, formatReviewReceipt({ sha: HEAD, verdict: "fix", counts }));
  assert.deepEqual(
    { posted: out.posted, verdict: out.verdict, counts: out.counts },
    { posted: true, verdict: "fix", counts },
  );
  assert.deepEqual(
    { head: out.head, pr: out.pr, issue: out.issue },
    { head: HEAD, pr: 7, issue: "159" },
  );
  assert.equal(out.text, `Receipt posted on PR #7 for head ${HEAD}: verdict fix (P0 0 · P1 1).`);
  assert.deepEqual(f.flow, [], "the board is the caller's");
  assert.doesNotMatch(out.receipt, /goes back to Fix/);
  assert.match(out.receipt, new RegExp(`tree: ${WORKTREE}`));
  assert.match(out.receipt, /thread: th_run/);
  assert.ok(out.receipt.endsWith(out.text), "the receipt ends with the outcome's sentence");
});

test("runPrReview: no P0/P1 posts a pass receipt and returns verdict pass", async () => {
  installStub({ status: "completed", rawOutput: P2_PROSE });
  const f = fakes();
  const out = await runPrReview({ issue: "159", cwd: WORKTREE }, () => undefined, f.deps);

  assert.equal(out.posted, true);
  assert.equal(out.verdict, "pass");
  assert.deepEqual(out.counts, { p0: 0, p1: 0, p2: 1, p3: 0 });
  assert.equal(out.text, `Receipt posted on PR #7 for head ${HEAD}: verdict pass.`);
  assert.doesNotMatch(out.receipt, /stays at Publish/);
  assert.deepEqual(f.flow, []);
});

test("runPrReview: a DEGRADED run posts nothing and returns no verdict", async () => {
  installStub({ status: "completed", rawOutput: P1_PROSE }, 1);
  const f = fakes();
  const out = await runPrReview({ issue: 159, cwd: WORKTREE }, () => undefined, f.deps);

  assert.deepEqual(
    f.gh.map((c) => c.args[1]),
    ["view"],
    "no gh pr comment",
  );
  assert.deepEqual(
    { posted: out.posted, verdict: out.verdict, counts: out.counts },
    {
      posted: false,
      verdict: null,
      counts: null,
    },
  );
  assert.match(out.text, /^No receipt was posted on PR #7 .*DEGRADED \(exit 1\)/);
  assert.match(out.receipt, /^DEGRADED — /);
  assert.deepEqual(f.flow, []);
});

test("runPrReview: a failed gh pr comment is not posted but keeps the judged verdict", async () => {
  installStub({ status: "completed", rawOutput: P1_PROSE });
  const f = fakes(1);
  const out = await runPrReview({ issue: 159, cwd: WORKTREE }, () => undefined, f.deps);

  assert.equal(out.posted, false);
  assert.equal(out.verdict, "fix");
  assert.match(out.text, /gh pr comment exited 1 \(HTTP 403\)/);
  assert.deepEqual(f.flow, []);
});

test("runPrReview: no issue is refused before gh or the companion", async () => {
  installStub({ status: "completed", rawOutput: P1_PROSE });
  const f = fakes();
  const out = await runPrReview({ cwd: WORKTREE }, () => undefined, f.deps);

  assert.match(out.text, /a pr-review needs issue/);
  assert.equal(out.receipt, out.text);
  assert.deepEqual({ posted: out.posted, verdict: out.verdict }, { posted: false, verdict: null });
  assert.deepEqual(f.gh, []);
  assert.equal(existsSync(RAN), false, "nothing spawned");
});

test("#265: a refused run carries the issue as its key (X#05 → x#5), not the raw text", async () => {
  const f = fakes();
  const out = await runPrReview({ issue: "X#05", cwd: WORKTREE }, () => undefined, f.deps);
  assert.equal(out.posted, false);
  assert.equal(out.issue, "x#5");
  assert.deepEqual(f.gh, []);
});

/** A fake Claude reviewer answering `text` as `model`, recording its calls (#272).
 * @param {string} text @param {string} model @param {{ prompt: string, cwd: string }[]} calls */
const fakeClaude = (text, model, calls) => async (/** @type {{ prompt: string, cwd: string }} */ input) => (calls.push(input), { ok: /** @type {const} */ (true), text, model }); // prettier-ignore

test("runPrReview: Codex off, Claude reviews the pinned PR; the receipt names it and the merge reads it (#272)", async () => {
  installStub({ status: "completed", rawOutput: P2_PROSE });
  process.env.CODEX_ENABLED = "false";
  const f = fakes();
  /** @type {{ prompt: string, cwd: string }[]} */
  const calls = [];
  const out = await runPrReview({ issue: 159, cwd: WORKTREE }, () => undefined, { ...f.deps, claude: fakeClaude(P1_PROSE, "claude-fable-5-2", calls) }); // prettier-ignore

  assert.equal(existsSync(RAN), false, "Codex never spawned");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.cwd, WORKTREE);
  assert.ok(calls[0]?.prompt.includes(`git diff ${BASE}...${HEAD}`), "the pr-review prompt");
  const counts = { p0: 0, p1: 1, p2: 0, p3: 0 };
  const body = formatReviewReceipt({ sha: HEAD, verdict: "fix", counts, reviewer: "Claude claude-fable-5-2" }); // prettier-ignore
  assert.equal(f.gh[1]?.input, body);
  assert.deepEqual([out.posted, out.verdict], [true, "fix"]);
  assert.match(out.receipt, /^reviewer: Claude claude-fable-5-2 \(Codex is off\)$/m);
  assert.equal(parseReviewReceipt(body)?.reviewer, "Claude claude-fable-5-2");
  assert.deepEqual(f.flow, []);
});

test("runPrReview: Codex on, the companion reviews; Claude is never called and the receipt has no reviewer line (#272)", async () => {
  installStub({ status: "completed", rawOutput: P2_PROSE });
  const f = fakes();
  /** @type {{ prompt: string, cwd: string }[]} */
  const calls = [];
  const out = await runPrReview({ issue: 159, cwd: WORKTREE }, () => undefined, { ...f.deps, claude: fakeClaude(P1_PROSE, "x", calls) }); // prettier-ignore
  assert.equal(calls.length, 0);
  assert.equal(existsSync(RAN), true, "Codex ran");
  assert.equal(out.verdict, "pass");
  assert.doesNotMatch(f.gh[1]?.input ?? "", /reviewer/);
});

test("runPrReview: findings is the complete review text, uncut; empty when the run was not judged (#164)", async () => {
  const long = `${block("P1")}\n${"detail line of the finding.\n".repeat(200)}\nTOTAL: 1 findings (0 P0, 1 P1, 0 P2, 0 P3)\n`; // prettier-ignore
  installStub({ status: "completed", rawOutput: long });
  const out = await runPrReview({ issue: 159, cwd: WORKTREE }, () => undefined, fakes().deps);
  assert.equal(out.verdict, "fix");
  assert.equal(out.findings, long);
  assert.match(out.receipt, /PARTIAL/, "the receipt stays distilled");
  installStub({ status: "completed", rawOutput: P1_PROSE }, 1);
  const degraded = await runPrReview({ issue: 159, cwd: WORKTREE }, () => undefined, fakes().deps); // prettier-ignore
  assert.equal(degraded.findings, "");
  const refused = await runPrReview({ cwd: WORKTREE }, () => undefined, fakes().deps);
  assert.equal(refused.findings, "");
});

test("runPrReview: pinned to another head than the pull request's, nothing runs and the head read comes back as moved (#163)", async () => {
  installStub({ status: "completed", rawOutput: P2_PROSE });
  const f = fakes();
  const pinned = "e".repeat(40);
  const out = await runPrReview({ issue: 159, cwd: WORKTREE, head: pinned }, () => undefined, f.deps); // prettier-ignore
  assert.equal(out.moved, HEAD);
  assert.equal(out.posted, false);
  assert.match(out.text, new RegExp(`not the pinned commit ${pinned}`));
  assert.deepEqual(
    f.gh.map((c) => c.args[1]),
    ["view"],
    "no comment posted",
  );
  assert.equal(existsSync(RAN), false, "nothing spawned");
  const same = await runPrReview({ issue: 159, cwd: WORKTREE, head: HEAD.toUpperCase() }, () => undefined, fakes().deps); // prettier-ignore
  assert.deepEqual([same.posted, same.verdict, same.moved], [true, "pass", undefined]);
});

test("runPrReview: headReadMs is the time limit of the head read; without it the read has none of its own (#163)", async () => {
  installStub({ status: "completed", rawOutput: P2_PROSE });
  const f = fakes();
  await runPrReview({ issue: 159, cwd: WORKTREE, head: "e".repeat(40), headReadMs: () => 42_000 }, () => undefined, f.deps); // prettier-ignore
  assert.equal(f.gh[0]?.timeoutMs, 42_000);
  const g = fakes();
  await runPrReview({ issue: 159, cwd: WORKTREE, head: "e".repeat(40) }, () => undefined, g.deps); // prettier-ignore
  assert.equal(g.gh[0]?.timeoutMs, undefined);
});

test('runPrReview: the wait out of time when the head read comes reads nothing, runs nothing and answers moved "" (#163)', async () => {
  installStub({ status: "completed", rawOutput: P2_PROSE });
  const f = fakes();
  const out = await runPrReview({ issue: 159, cwd: WORKTREE, head: HEAD, headReadMs: () => 0 }, () => undefined, f.deps); // prettier-ignore
  assert.deepEqual([out.moved, out.posted, f.gh], ["", false, []]);
  assert.match(out.text, /ran out before the pull request's head was read/);
  assert.equal(existsSync(RAN), false, "nothing spawned");
});

test("runPrReview: with sentToFix it is a re-check; findings is what is open now, kept with its ids (#162)", async () => {
  const earlier = `${block("P1")}\nTOTAL: 1 findings (0 P0, 1 P1, 0 P2, 0 P3)\n`;
  installStub({ status: "completed", rawOutput: "EARLIER F1: open\n\nTOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)\n" }); // prettier-ignore
  const out = await runPrReview({ issue: 159, cwd: WORKTREE, sentToFix: { head: "e".repeat(40), findings: earlier } }, () => undefined, fakes().deps); // prettier-ignore
  assert.equal(out.verdict, "fix");
  assert.deepEqual(
    out.kept?.findings.map((f) => f.id),
    ["F1"],
  );
  assert.equal(out.findings, out.kept?.text);
  assert.match(
    out.findings,
    /^## \[P1\] A hole[\s\S]*TOTAL: 1 findings \(0 P0, 1 P1, 0 P2, 0 P3\)$/,
  );
});

test(
  "runPrReview: the publish's stop ends the companion's whole tree and leaves no child (#345)",
  { timeout: 5000 },
  async () => {
    const pidsFile = path.join(TMP, "pids.json");
    // A companion that starts two children (marker xm-kt-marker) and runs until it is ended; its
    // `cancel` (run first on a stop) ends at once.
    writeFileSync(STUB, `import { spawn } from "node:child_process"; import { writeFileSync } from "node:fs"; if (process.argv[2] === "cancel") process.exit(0); const k = [0, 1].map(() => spawn(process.execPath, ["-e", "setInterval(() => {}, 1e3)", "xm-kt-marker"], { stdio: "ignore" })); setTimeout(() => writeFileSync(${JSON.stringify(pidsFile)}, JSON.stringify([process.pid, ...k.map((c) => c.pid)])), 100); setInterval(() => {}, 1e3);`); // prettier-ignore
    const c = new AbortController();
    /** @type {number[]} */ let pids = [];
    const alive = (/** @type {number} */ pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    try {
      const p = runPrReview({ issue: 159, cwd: WORKTREE }, () => undefined, { ...fakes().deps, signal: c.signal }); // prettier-ignore
      for (let i = 0; i < 150 && !existsSync(pidsFile); i++)
        await new Promise((r) => setTimeout(r, 20));
      /** @type {unknown} */ const raw = JSON.parse(readFileSync(pidsFile, "utf8"));
      pids = /** @type {number[]} */ (raw);
      c.abort();
      const out = await p;
      assert.equal(out.posted, false);
      assert.deepEqual(pids.filter(alive), [], "processes left");
    } finally {
      for (const pid of pids) if (alive(pid)) process.kill(pid, "SIGKILL");
    }
  },
);
