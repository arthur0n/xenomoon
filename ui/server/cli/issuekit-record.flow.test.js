// `issuekit record` (#114), the flows the unit tests miss: the text the command writes read back
// by the real readers, the contract path end to end, every refusal, and the evidence folder across
// commands. A stateful fake gh holds the thread; no test reaches the real gh or the network, and
// every project is a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cmdRecord } from "./issuekit-record.js";
import { answerHowFar } from "./issuekit-record.fixture.js";
import { parseObject } from "./issuekit-lib.js";
import { cmdAttempt } from "./issuekit-attempt.js";
import { digestOf, pieceOf, recordOf } from "./issuekit-show.js";
import { laneVerdict } from "./issuekit-push.js";
import { markOf } from "../../lib/issue-texts.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */
/** @typedef {{ args: string[], input?: string }} Call */

const SHA = "a".repeat(40);
const SHA_B = "b".repeat(40);
/** @param {unknown} v @returns {RunResult} */
const ok = (v) => ({ status: 0, out: JSON.stringify(v), err: "" });
const none = { status: 0, out: "", err: "" };
const fail = { status: 1, out: "", err: "HTTP 500" };

/**
 * A fake gh with a thread: POST adds a comment, PATCH replaces one, `issue edit --body-file`
 * sets the body. Any call it does not know fails, so nothing can reach a real gh.
 * @param {{ body?: string | null, comments?: string[], failPost?: boolean, failEdit?: boolean }} [o]
 */
function fakeGh({ body = "", comments = [], failPost = false, failEdit = false } = {}) {
  /** @type {Call[]} */
  const calls = [];
  const state = { body };
  const thread = comments.map((b, i) => ({ id: 10 + i, body: b }));
  let next = 100;
  /** @param {string | undefined} input */
  const sent = (input) => String(parseObject(input ?? "{}")?.body);
  /** @param {string[]} args @param {string | undefined} input @returns {RunResult} */
  const api = (args, input) => {
    if (args.includes("POST")) {
      if (failPost) return fail;
      const id = next++;
      thread.push({ id, body: sent(input) });
      return ok({ id });
    }
    if (args.includes("PATCH")) {
      const c = thread.find((t) => `repos/octo/app/issues/comments/${t.id}` === args[3]);
      if (!c) return { status: 1, out: "", err: "HTTP 404 Not Found" };
      c.body = sent(input);
      return ok({ id: c.id });
    }
    if (args[1]?.endsWith("/comments")) return ok([thread]);
    if (args[1] === "repos/octo/app/issues/7") return ok({ body: state.body });
    return { status: 1, out: "", err: "unexpected gh call" };
  };
  /** @param {string[]} args @param {string | undefined} input @returns {RunResult} */
  const issue = (args, input) => {
    // A failed proof reads the issue's state first (#232): the issue is open here.
    if (args[1] === "view" && args.includes("state")) return ok({ state: "OPEN" });
    if (args[1] === "view") return ok({ comments: thread.map((c) => ({ body: c.body })) });
    if (args[1] === "close") return none;
    if (args[1] !== "edit") return { status: 1, out: "", err: "unexpected gh call" };
    if (!args.includes("--body-file")) return none;
    if (failEdit) return fail;
    state.body = input ?? "";
    return none;
  };
  /** @param {string[]} args @param {{ input?: string }} [opts] @returns {RunResult} */
  const gh = (args, opts) => {
    calls.push({ args, input: opts?.input });
    if (args[0] === "api") return api(args, opts?.input);
    if (args[0] === "issue") return issue(args, opts?.input);
    return { status: 1, out: "", err: "unexpected gh call" };
  };
  return { gh, calls, thread, state };
}

/** @param {Call[]} calls */
const writes = (calls) =>
  calls.filter((c) => c.args.includes("-X") || (c.args[0] === "issue" && c.args[1] !== "view"));
/** @param {Call[]} calls */
const posts = (calls) => calls.filter((c) => c.args.includes("POST"));
/** @param {ReturnType<typeof fakeGh>} fake */
const node = (fake) => ({
  number: 7,
  title: "t",
  comments: fake.thread.map((c) => ({ body: c.body })),
});

const project = () => realpathSync(mkdtempSync(path.join(tmpdir(), "record-flow-")));
/** @param {string} dir */
const evidenceFiles = (dir, issue = 7) => {
  const d = path.join(dir, ".xenomoon", "evidence", "octo__app", String(issue));
  return existsSync(d) ? readdirSync(d) : [];
};
/** @param {string} dir @param {string} text */
const source = (dir, text, name = "out.txt") => {
  const p = path.join(dir, name);
  writeFileSync(p, text);
  return p;
};

/** Runs `cmdRecord`; the printed lines, or the refusal.
 * @param {string} kind @param {unknown} fields @param {ReturnType<typeof fakeGh>} fake @param {string} cwd
 * @param {{ extra?: Record<string, string | boolean>, pos?: string[], raw?: string }} [o] */
function rec(kind, fields, fake, cwd, { extra = {}, pos = ["7"], raw } = {}) {
  /** @type {string[]} */
  const lines = [];
  try {
    cmdRecord(
      pos,
      { kind, "from-file": "-", repo: "octo/app", ...extra },
      {
        gh: fake.gh,
        cwd,
        now: new Date("2026-11-29T15:00:00Z"),
        log: (l) => lines.push(l),
        readInput: () => raw ?? JSON.stringify(fields),
      },
    );
  } catch (e) {
    return { error: /** @type {Error} */ (e).message, lines };
  }
  return { lines, error: undefined };
}

const qa = {
  verdict: "PASS",
  validate: "ok",
  build: "ok",
  test: "ok",
  smoke: "ok",
  regressionTest: "ui/x.test.js fails without the fix",
  tree: "clean",
  head: "abc1234",
  verified: SHA,
  content: SHA,
};
const review = {
  verdict: "pass",
  probed: "the board",
  findings: ["none"],
  testGuardsBug: "yes — it fails without the fix",
  head: "abc1234",
  verified: SHA,
  content: SHA,
};
const failed = {
  result: "failed",
  step: "open the board",
  expected: "3 slices",
  shown: "2 slices",
};
const works = { result: "works", step: "open the board", expected: "3 slices", shown: "3 slices" };
const triage = { summary: "board drops slices", severity: "high", area: "hub", confidence: "high" };
const screening = { duplicate: "no", searched: "board slices", kind: "bug", fitsOneIssue: "yes" };
const contract = {
  what: "the board keeps every slice",
  why: "slices vanish",
  doneWhen: ["the board shows all slices"],
  notInScope: "styling",
  howFar: "merged",
  proof: "open the board",
  businessRules: ['"keep it short"'],
};

// ── (a) round trips with the real readers ──────────────────────────────────

test("round trip: the text written for proof, triage and screening is the record the reader picks, whole", () => {
  /** @type {Array<["proof" | "triage" | "screening", unknown]>} */
  const cases = [
    ["proof", failed],
    ["triage", triage],
    ["screening", screening],
  ];
  for (const [kind, fields] of cases) {
    const fake = fakeGh({ comments: ["a person's words"] });
    assert.equal(rec(kind, fields, fake, project()).error, undefined, kind);
    const written = fake.thread.at(-1)?.body ?? "";
    assert.ok(written.startsWith(markOf(kind)), kind);
    assert.equal(recordOf(node(fake), kind)?.body, written, kind);
    assert.equal(pieceOf(node(fake), kind), written.trimEnd(), kind);
  }
});

test("round trip: a second triage REPLACES the first (one comment, the new text); a second screening too", () => {
  for (const kind of /** @type {const} */ (["triage", "screening"])) {
    const fake = fakeGh();
    const d = project();
    const first = kind === "triage" ? triage : screening;
    const second =
      kind === "triage"
        ? { ...triage, summary: "second summary" }
        : { ...screening, searched: "second search" };
    rec(kind, first, fake, d);
    const r = rec(kind, second, fake, d);
    assert.match(r.lines[0] ?? "", new RegExp(`^recorded ${kind} #7: replaced comment 100$`));
    assert.equal(fake.thread.length, 1, kind);
    assert.equal(posts(fake.calls).length, 1, kind);
    assert.match(pieceOf(node(fake), kind), /second (summary|search)/, kind);
    assert.doesNotMatch(pieceOf(node(fake), kind), /board drops slices|board slices/, kind);
  }
});

test("round trip: a second qa ADDS a comment and the qa lane shows the newest; a review the same in the review lane", () => {
  const fake = fakeGh();
  const d = project();
  rec("qa", qa, fake, d);
  rec("qa", { ...qa, verified: SHA_B, content: SHA_B }, fake, d);
  rec("review", review, fake, d);
  rec("review", { ...review, verified: SHA_B, content: SHA_B }, fake, d);
  assert.equal(fake.thread.length, 4);
  const lane = digestOf(node(fake), { lane: "qa" });
  assert.match(lane, /🧪 QA \(newest.*1 older in lane\)/);
  assert.ok(lane.includes(`qa-verified: ${SHA_B}`));
  assert.ok(!lane.includes(`qa-verified: ${SHA}`));
  const rv = digestOf(node(fake), { lane: "review" });
  assert.match(rv, /🔎 REVIEW \(newest.*1 older in lane\)/);
  assert.ok(rv.includes(`review-verified: ${SHA_B}`));
  assert.ok(!rv.includes(`review-verified: ${SHA}`));
  const bodies = fake.thread.map((c) => c.body);
  assert.equal(laneVerdict("qa", bodies).sha, SHA_B);
  assert.equal(laneVerdict("review", bodies).state, "pass");
});

// ── (b) the contract path ──────────────────────────────────────────────────

test("contract: an empty, blank or missing body keeps nothing; the body is replaced", () => {
  for (const body of ["", "  \n\t\n", null]) {
    const fake = fakeGh({ body });
    const r = rec("contract", contract, fake, answerHowFar(project(), "merged"));
    assert.equal(r.error, undefined);
    assert.equal(posts(fake.calls).length, 0, JSON.stringify(body));
    assert.match(r.lines[0] ?? "", /replaced the issue body \(no original text to keep\)/);
    assert.match(fake.state.body ?? "", /^What: the board keeps every slice\n/);
  }
});

test("contract: a body that is already a contract is replaced by the new one with no kept comment", () => {
  const first = fakeGh({ body: "an issue" });
  const d = answerHowFar(project(), "merged");
  rec("contract", contract, first, d);
  const second = fakeGh({ body: first.state.body });
  const r = rec("contract", { ...contract, what: "another what" }, second, d);
  assert.equal(r.error, undefined);
  assert.equal(second.thread.length, 0);
  assert.match(r.lines[0] ?? "", /no original text to keep/);
  assert.match(second.state.body ?? "", /^What: another what\n/);
});

test("contract: a hand-written body is kept ONCE, quoted, then replaced; a rerun keeps nothing more", () => {
  const original = "## Symptom\nthe board drops slices\n\nsteps: open it";
  const fake = fakeGh({ body: original });
  const d = answerHowFar(project(), "merged");
  assert.equal(rec("contract", contract, fake, d).error, undefined);
  assert.equal(fake.thread.length, 1);
  assert.equal(
    fake.thread[0]?.body.split("\n").slice(3).join("\n"),
    "> ## Symptom\n> the board drops slices\n>\n> steps: open it",
  );
  assert.match(fake.state.body ?? "", /^What: /);
  rec("contract", contract, fake, d);
  assert.equal(fake.thread.length, 1);
});

test("contract: the kept text is cut at 4000 characters (code points) with the note; exactly 4000 has no note", () => {
  const long = fakeGh({ body: "😀".repeat(4001) });
  rec("contract", contract, long, answerHowFar(project(), "merged"));
  const kept = long.thread[0]?.body ?? "";
  assert.ok(kept.includes(`> ${"😀".repeat(4000)}\n`));
  assert.ok(!kept.includes("😀".repeat(4001)));
  assert.match(kept, /\*1 more characters were left out here/);
  const exact = fakeGh({ body: "y".repeat(4000) });
  rec("contract", contract, exact, answerHowFar(project(), "merged"));
  assert.doesNotMatch(exact.thread[0]?.body ?? "", /left out here/);
});

test("contract: gate lines in the old body are NOT read as a QA or review pass once kept", () => {
  const original = [
    "## 🧪 QA — PASS",
    `qa-verified: ${SHA}`,
    "## 🔎 REVIEW — pass",
    `review-verified: ${SHA}`,
  ].join("\n");
  // the reader does read them as passes when they sit at the line start (the test is not blind)
  assert.equal(laneVerdict("qa", [original]).state, "pass");
  assert.equal(laneVerdict("review", [original]).state, "pass");
  const fake = fakeGh({ body: original });
  rec("contract", contract, fake, answerHowFar(project(), "merged"));
  const bodies = fake.thread.map((c) => c.body);
  assert.equal(bodies.length, 1);
  assert.deepEqual(laneVerdict("qa", bodies), { state: "none", sha: "", heading: "" });
  assert.deepEqual(laneVerdict("review", bodies), { state: "none", sha: "", heading: "" });
});

test("contract: the kept comment is written and the body edit fails — the error says so; a rerun keeps no second copy", () => {
  const original = "## Symptom\nthe board drops slices";
  const fake = fakeGh({ body: original, failEdit: true });
  const d = answerHowFar(project(), "merged");
  const r = rec("contract", contract, fake, d);
  assert.match(
    r.error ?? "",
    /the original text is kept in comment 100; the body of octo\/app#7 was not replaced .*: run the same command again/,
  );
  assert.doesNotMatch(r.error ?? "", /Nothing was recorded/);
  assert.equal(fake.thread.length, 1);
  assert.ok(fake.thread[0]?.body.startsWith(`${markOf("original")}\n`));
  assert.equal(fake.state.body, original);
  // the rerun finds the marked comment and keeps nothing more, while the edit still fails
  const again = rec("contract", contract, fake, d);
  assert.match(again.error ?? "", /gh failed to replace the body.*Nothing was recorded/);
  assert.equal(fake.thread.length, 1);
  // a rerun once gh works: still one kept comment, the body is the contract
  const ok3 = fakeGh({ body: original });
  ok3.thread.push(...fake.thread);
  const done = rec("contract", contract, ok3, d);
  assert.match(done.lines[0] ?? "", /original text already kept in comment 100\)$/);
  assert.equal(ok3.thread.length, 1);
  assert.match(ok3.state.body ?? "", /^What: /);
  // the kept comment is no piece and no lane verdict
  for (const p of /** @type {const} */ (["design", "plan", "proof", "triage", "screening"]))
    assert.equal(recordOf(node(ok3), p), null, p);
  assert.equal(laneVerdict("qa", [ok3.thread[0]?.body ?? ""]).state, "none");
});

test("record --kind original is refused: only the contract keeps an original text", () => {
  const d = project();
  const fake = fakeGh();
  const r = rec("original", { x: "y" }, fake, d);
  assert.match(r.error ?? "", /"original" is not written here: .*--kind contract/);
  assert.deepEqual(writes(fake.calls), []);
  assert.equal(existsSync(path.join(d, ".xenomoon")), false);
});

// ── (c) refusals ───────────────────────────────────────────────────────────

/** @param {string} what @param {ReturnType<typeof rec>} r @param {ReturnType<typeof fakeGh>} fake @param {string} d @param {RegExp} rx */
function refused(what, r, fake, d, rx) {
  assert.match(r.error ?? "", rx, what);
  assert.deepEqual(writes(fake.calls), [], what);
  assert.deepEqual(r.lines, [], what);
  assert.equal(existsSync(path.join(d, ".xenomoon")), false, what);
}

test("refusals of the command: kind, file, JSON and fields — thrown, no write call, no .xenomoon", () => {
  const d = project();
  /** @type {Array<[string, string, unknown, Record<string, string | boolean>, RegExp, string?]>} */
  const cases = [
    ["unknown kind", "nope", {}, {}, /has no template here/],
    ["no kind", "", {}, {}, /has no template here/],
    ["design", "design", {}, {}, /only by the design tool/],
    ["plan", "plan", {}, {}, /only by the design tool/],
    ["attempt", "attempt", {}, {}, /issuekit attempt <N>/],
    ["no --from-file", "triage", undefined, { "from-file": "" }, /--from-file is missing/],
    ["array", "triage", undefined, {}, /not a JSON object/, "[1]"],
    ["not JSON", "triage", undefined, {}, /not a JSON object/, "{oops"],
    ["a string", "triage", undefined, {}, /not a JSON object/, '"x"'],
    ["null", "triage", undefined, {}, /not a JSON object/, "null"],
    ["unknown field", "triage", { ...triage, bogus: "x" }, {}, /bogus/],
    [
      "over its limit",
      "triage",
      { ...triage, summary: "s".repeat(151) },
      {},
      /"summary" is 151 characters/,
    ],
    ["missing required", "triage", { summary: "s" }, {}, /severity/],
    ["bad value", "triage", { ...triage, severity: "huge" }, {}, /severity/],
  ];
  for (const [what, kind, fields, extra, rx, raw] of cases) {
    const fake = fakeGh();
    refused(what, rec(kind, fields, fake, d, { extra, raw }), fake, d, rx);
  }
});

test("refusals of the command: evidence flags and issue numbers — thrown, no write call, no .xenomoon", () => {
  const d = project();
  const src = source(d, "ok\n");
  const big = source(d, "x".repeat(1024 * 1024 + 1), "big.txt");
  const bin = source(d, "a\u0000b", "bin.bin");
  /** @type {Array<[string, string, unknown, Record<string, string | boolean>, RegExp, string[]?]>} */
  const cases = [
    [
      "contract + evidence",
      "contract",
      contract,
      { "evidence-file": src },
      /takes no evidence file/,
    ],
    [
      "proof works + evidence",
      "proof",
      works,
      { "evidence-file": src },
      /removes the evidence folder/,
    ],
    [
      "proof none + evidence",
      "proof",
      { result: "none" },
      { "evidence-file": src },
      /removes the evidence folder/,
    ],
    [
      "evidence without a path",
      "qa",
      qa,
      { "evidence-file": true },
      /--evidence-file needs a path/,
    ],
    [
      "missing evidence file",
      "qa",
      qa,
      { "evidence-file": path.join(d, "nope") },
      /does not exist/,
    ],
    ["binary evidence", "qa", qa, { "evidence-file": bin }, /not text/],
    ["evidence over 1 MB", "qa", qa, { "evidence-file": big }, /over the 1 MB limit/],
    [
      "evidence inside the json",
      "qa",
      { ...qa, evidence: "x" },
      {},
      /filled by --evidence-file only/,
    ],
    ["issue 0", "triage", triage, {}, /needs the issue number first/, ["0"]],
    ["issue abc", "triage", triage, {}, /needs the issue number first/, ["abc"]],
    ["issue 7/../8", "triage", triage, {}, /needs the issue number first/, ["7/../8"]],
    ["no issue", "triage", triage, {}, /needs the issue number first/, []],
  ];
  for (const [what, kind, fields, extra, rx, pos] of cases) {
    const fake = fakeGh();
    refused(what, rec(kind, fields, fake, d, { extra, pos }), fake, d, rx);
  }
});

test("stdin: --from-file - reads the fields from the injected stdin exactly once", () => {
  const fake = fakeGh();
  /** @type {string[]} */
  const reads = [];
  cmdRecord(
    ["7"],
    { kind: "triage", "from-file": "-", repo: "octo/app" },
    {
      gh: fake.gh,
      cwd: project(),
      log: () => {},
      readInput: (s) => {
        reads.push(s);
        return JSON.stringify(triage);
      },
    },
  );
  assert.deepEqual(reads, ["-"]);
  assert.equal(fake.thread.length, 1);
});

// ── (d) the evidence folder across commands ────────────────────────────────

test("evidence: record qa + attempt on one issue make two files; proof failed keeps them; proof works removes them and says how many", () => {
  const d = project();
  const fake = fakeGh();
  assert.equal(
    rec("qa", qa, fake, d, { extra: { "evidence-file": source(d, "qa out\n") } }).error,
    undefined,
  );
  /** @type {string[]} */
  const lines = [];
  cmdAttempt(
    ["7"],
    {
      result: "failed",
      repo: "octo/app",
      "evidence-file": source(d, "attempt out\n", "b.txt"),
      "from-file": "-",
    },
    {
      gh: fake.gh,
      cwd: d,
      now: new Date("2026-11-29T15:00:00Z"),
      log: (l) => lines.push(l),
      readInput: () => JSON.stringify({ hypothesis: "h", conclusion: "c" }),
    },
  );
  assert.deepEqual(evidenceFiles(d).sort(), [
    "2026-11-29T15-00-00Z-attempt.txt",
    "2026-11-29T15-00-00Z-qa.txt",
  ]);
  assert.equal(rec("proof", failed, fakeGh(), d).error, undefined);
  assert.equal(evidenceFiles(d).length, 2);
  const broken = rec("proof", works, fakeGh({ failPost: true }), d);
  assert.match(broken.error ?? "", /Nothing was recorded/);
  assert.equal(evidenceFiles(d).length, 2);
  const r = rec("proof", works, fakeGh(), d);
  assert.match(
    r.lines[0] ?? "",
    /^recorded proof #7: created comment \d+; evidence folder: 2 file\(s\) removed$/,
  );
  assert.equal(existsSync(path.join(d, ".xenomoon", "evidence", "octo__app", "7")), false);
});

test("evidence: proof none removes the folder too, and the evidence of another issue stays", () => {
  const d = project();
  rec("qa", qa, fakeGh(), d, { extra: { "evidence-file": source(d, "x") } });
  const other = fakeGh();
  rec("qa", qa, other, d, { pos: ["8"], extra: { "evidence-file": source(d, "y") } });
  const r = rec("proof", { result: "none" }, fakeGh(), d);
  assert.match(r.lines[0] ?? "", /evidence folder: 1 file\(s\) removed$/);
  assert.equal(evidenceFiles(d, 7).length, 0);
  assert.equal(evidenceFiles(d, 8).length, 1);
});

test(
  "evidence: a read-only folder — the proof is written, the line says the folder was not removed, no throw",
  { skip: process.getuid?.() === 0 },
  () => {
    const d = project();
    const fake = fakeGh();
    rec("qa", qa, fake, d, { extra: { "evidence-file": source(d, "x") } });
    const folder = path.join(d, ".xenomoon", "evidence", "octo__app", "7");
    chmodSync(folder, 0o555);
    try {
      const r = rec("proof", works, fake, d);
      assert.equal(r.error, undefined);
      assert.equal(fake.thread.length, 2); // the qa and the proof
      assert.match(
        r.lines[0] ?? "",
        /^recorded proof #7: created comment \d+; evidence folder not removed: evidence: the folder of issue 7 could not be removed \(EACCES.*Make it writable/,
      );
    } finally {
      chmodSync(folder, 0o755);
    }
    assert.equal(evidenceFiles(d).length, 1);
  },
);
