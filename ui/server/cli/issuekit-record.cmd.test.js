// `issuekit record` (#114): the one command that writes a text on an issue. A fake gh answers
// every call; no test reaches gh or the network. Each project is a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cmdRecord } from "./issuekit-record.js";
import { answerHowFar } from "./issuekit-record.fixture.js";
import { cmdAttempt } from "./issuekit-attempt.js";
import { parseObject } from "./issuekit-lib.js";
import { markOf } from "../../lib/issue-texts.js";
import { renderRecord } from "../../lib/issue-kinds.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */
/** @typedef {{ args: string[], input?: string }} Call */

const ok = (/** @type {unknown} */ v) => ({ status: 0, out: JSON.stringify(v), err: "" });
const SHA = "a".repeat(40);

/** A fake gh routed by the call. `comments`: the issue's comments; `body`: its body;
 * `failWrites`: every write answers HTTP 500.
 * @param {{ comments?: unknown[], body?: string | null, failWrites?: boolean }} [o] */
function fakeGh({ comments = [], body = "", failWrites = false } = {}) {
  /** @type {Call[]} */
  const calls = [];
  /** @param {string[]} args @param {{ input?: string }} [opts] @returns {RunResult} */
  const gh = (args, opts) => {
    calls.push({ args, input: opts?.input });
    // A failed proof reads the issue's state first (#232): the issue is open here.
    if (args[1] === "view" && args.includes("state")) return ok({ state: "OPEN" });
    const isWrite = args.includes("-X") || args[0] === "issue";
    if (failWrites && isWrite) return { status: 1, out: "", err: "HTTP 500" };
    if (args.includes("POST")) return ok({ id: 900 + calls.length });
    if (args.includes("PATCH")) return ok({ id: 1 });
    if (args[0] === "issue") return { status: 0, out: "", err: "" };
    if (args[1]?.endsWith("/comments")) return ok([comments]);
    return ok({ body });
  };
  return { gh, calls };
}

/** The `body` of the JSON a call sent on stdin. @param {Call | undefined} c @returns {string} */
const bodyOf = (c) => {
  const b = parseObject(c?.input ?? "")?.body;
  return typeof b === "string" ? b : "";
};

/** @param {Call[]} calls */
const writes = (calls) =>
  calls.filter((c) => c.args.includes("-X") || (c.args[0] === "issue" && c.args[1] !== "view"));

const project = () => mkdtempSync(path.join(tmpdir(), "record-cmd-"));
/** @param {string} dir */
const evidenceFiles = (dir, issue = 7) => {
  const d = path.join(dir, ".xenomoon", "evidence", "octo__app", String(issue));
  return existsSync(d) ? readdirSync(d) : [];
};

/** Runs the command; returns the printed lines, or the refusal.
 * @param {string} kind @param {unknown} fields @param {ReturnType<typeof fakeGh>} fake @param {string} cwd
 * @param {Record<string, string>} [extra] */
function record(kind, fields, fake, cwd, extra = {}) {
  /** @type {string[]} */
  const lines = [];
  try {
    cmdRecord(
      ["7"],
      { kind, "from-file": "-", repo: "octo/app", ...extra },
      {
        gh: fake.gh,
        cwd,
        now: new Date("2026-11-29T15:00:00Z"),
        log: (l) => lines.push(l),
        readInput: () => JSON.stringify(fields),
      },
    );
  } catch (e) {
    return { error: /** @type {Error} */ (e).message, lines };
  }
  return { lines };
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
const works = { result: "works", step: "open the board", expected: "3 slices", shown: "3 slices" };
const triage = { summary: "board drops slices", severity: "high", area: "hub", confidence: "high" };
const contract = {
  what: "the board keeps every slice",
  why: "slices vanish",
  doneWhen: ["the board shows all slices"],
  notInScope: "styling",
  howFar: "merged",
  proof: "open the board",
  businessRules: ['"keep it short"'],
};

test("append (qa): a NEW comment is POSTed with the rendered text; the evidence is saved first and its path is in the text", () => {
  const dir = project();
  const src = path.join(dir, "out.txt");
  writeFileSync(src, "all 12 passed\n");
  const fake = fakeGh({ comments: [{ id: 40, body: `${markOf("qa")}\nan older QA` }] });
  const r = record("qa", qa, fake, dir, { "evidence-file": src });
  assert.equal(r.error, undefined);
  const [w] = writes(fake.calls);
  assert.deepEqual(w?.args, [
    "api",
    "-X",
    "POST",
    "repos/octo/app/issues/7/comments",
    "--input",
    "-",
  ]);
  const body = bodyOf(w);
  assert.ok(body.startsWith(markOf("qa")));
  const [file] = evidenceFiles(dir);
  assert.match(
    body,
    new RegExp(`\\*\\*EVIDENCE:\\*\\* \`\\.xenomoon/evidence/octo__app/7/${file}\``),
  );
  assert.match(r.lines[0] ?? "", /^recorded qa #7: created comment \d+$/);
});

test("the evidence path is rendered in each kind that takes it: qa, review, proof, triage, waiting", () => {
  const review = {
    verdict: "pass",
    probed: "the board",
    findings: ["none"],
    testGuardsBug: "yes — it fails without the fix",
    head: "abc1234",
    verified: SHA,
    content: SHA,
  };
  const failed = { result: "failed", step: "s", expected: "e", shown: "x" };
  const waiting = { state: "waiting for the owner", decision: "A or B" };
  /** @type {Array<[string, unknown]>} */
  const kinds = [
    ["qa", qa],
    ["review", review],
    ["proof", failed],
    ["triage", triage],
    ["waiting", waiting],
  ];
  for (const [kind, fields] of kinds) {
    const dir = project();
    const src = path.join(dir, "out.txt");
    writeFileSync(src, "x\n");
    const fake = fakeGh();
    assert.equal(record(kind, fields, fake, dir, { "evidence-file": src }).error, undefined, kind);
    const [file] = evidenceFiles(dir);
    assert.ok(
      bodyOf(writes(fake.calls)[0]).includes(
        `**EVIDENCE:** \`.xenomoon/evidence/octo__app/7/${file}\``,
      ),
      kind,
    );
  }
});

test("replace (triage): the marked comment is found and PATCHed in place", () => {
  const dir = project();
  const fake = fakeGh({ comments: [{ id: 40, body: `${markOf("triage")}\nold` }] });
  const r = record("triage", triage, fake, dir);
  assert.equal(r.error, undefined);
  assert.deepEqual(writes(fake.calls)[0]?.args.slice(0, 4), [
    "api",
    "-X",
    "PATCH",
    "repos/octo/app/issues/comments/40",
  ]);
  assert.equal(r.lines[0], "recorded triage #7: replaced comment 40");
});

test("body (contract): an original body is kept in the thread (first 4000 characters) before the body is replaced; a contract body is not kept", () => {
  const dir = answerHowFar(project(), "merged");
  const original = `## Symptom\nqa-verified: ${SHA}\n${"x".repeat(4100)}`;
  const fake = fakeGh({ body: original });
  const r = record("contract", contract, fake, dir);
  assert.equal(r.error, undefined);
  const [kept, edit] = writes(fake.calls);
  const keptBody = bodyOf(kept);
  assert.match(
    keptBody,
    /^<!-- issuekit:record kind=original -->\n\*\*The original text of this issue\*\*/,
  );
  assert.match(keptBody, /\n> ## Symptom\n> qa-verified: /);
  assert.match(
    keptBody,
    new RegExp(`${[...original].length - 4000} more characters were left out`),
  );
  assert.deepEqual(edit?.args, ["issue", "edit", "7", "-R", "octo/app", "--body-file", "-"]);
  assert.match(edit?.input ?? "", /^What: the board keeps every slice\n/);
  assert.match(
    r.lines[0] ?? "",
    /replaced the issue body \(the original text kept in comment \d+\)/,
  );
  const again = fakeGh({ body: edit?.input ?? "" });
  record("contract", contract, again, dir);
  assert.deepEqual(
    writes(again.calls).map((c) => c.args[0]),
    ["issue"],
  );
});

test("body (contract): an intake body (issuekit's own, its mark last) is kept ONCE as the original, then replaced", () => {
  const dir = answerHowFar(project(), "merged");
  const intake = renderRecord("intake", { whatHappened: "the board drops slices" }, { issue: 7 });
  const fake = fakeGh({ body: intake });
  assert.equal(record("contract", contract, fake, dir).error, undefined);
  const [kept, edit] = writes(fake.calls);
  assert.match(bodyOf(kept), /^<!-- issuekit:record kind=original -->\n/);
  assert.match(bodyOf(kept), /\n> \*\*What happened:\*\* the board drops slices\n/);
  assert.equal(edit?.args[0], "issue");
  const again = fakeGh({ body: intake, comments: [{ id: 55, body: bodyOf(kept) }] });
  assert.equal(record("contract", contract, again, dir).error, undefined);
  assert.deepEqual(
    writes(again.calls).map((c) => c.args[0]),
    ["issue"],
    "a rerun keeps no second copy",
  );
});

test("prd: a normal replace kind — created when none, the marked prd comment replaced in place", () => {
  const dir = project();
  const fields = { prd: "design/board.md", acceptance: ["the board shows all slices"] };
  const fresh = fakeGh();
  const r = record("prd", fields, fresh, dir);
  assert.equal(r.error, undefined);
  const [post] = writes(fresh.calls);
  assert.ok(post?.args.includes("POST"));
  assert.equal(bodyOf(post), renderRecord("prd", fields, { issue: 7 }));
  assert.match(r.lines[0] ?? "", /^recorded prd #7: created comment \d+$/);
  const old = fakeGh({ comments: [{ id: 41, body: `${markOf("prd")}\nold` }] });
  const again = record("prd", fields, old, dir);
  assert.deepEqual(writes(old.calls)[0]?.args.slice(0, 4), [
    "api",
    "-X",
    "PATCH",
    "repos/octo/app/issues/comments/41",
  ]);
  assert.equal(again.lines[0], "recorded prd #7: replaced comment 41");
});

test("proof works removes the evidence folder; proof failed keeps it; a failed write keeps it and saves nothing", () => {
  const dir = project();
  const folder = path.join(dir, ".xenomoon", "evidence", "octo__app", "7");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "a.txt"), "a");
  const src = path.join(dir, "out.txt");
  writeFileSync(src, "shown\n");
  const failed = { result: "failed", step: "s", expected: "e", shown: "x" };
  const broken = record("proof", failed, fakeGh({ failWrites: true }), dir, {
    "evidence-file": src,
  });
  assert.match(broken.error ?? "", /Nothing was recorded/);
  assert.deepEqual(evidenceFiles(dir), ["a.txt"]);
  assert.equal(record("proof", failed, fakeGh(), dir).error, undefined);
  assert.deepEqual(evidenceFiles(dir), ["a.txt"]);
  assert.equal(record("proof", works, fakeGh({ failWrites: true }), dir).lines.length, 0);
  assert.deepEqual(evidenceFiles(dir), ["a.txt"]);
  const r = record("proof", works, fakeGh(), dir);
  assert.match(r.lines[0] ?? "", /; evidence folder: 1 file\(s\) removed$/);
  assert.equal(existsSync(folder), false);
});

test("every refusal throws, makes no gh write call, saves no evidence file, and lists the kind's fields", () => {
  const dir = project();
  const src = path.join(dir, "out.txt");
  writeFileSync(src, "x\n");
  /** @type {Array<[string, unknown, Record<string, string>, RegExp]>} */
  const cases = [
    ["design", {}, {}, /only by the design tool/],
    ["plan", {}, {}, /only by the design tool/],
    ["attempt", {}, {}, /issuekit attempt <N>/],
    ["intake", { whatHappened: "x" }, {}, /"intake" is not written here: .*`issuekit new`/],
    ["nope", {}, {}, /has no template here: use one of screening/],
    [
      "prd",
      { prd: "../x.md", acceptance: ["a"] },
      {},
      /"prd" is "\.\.\/x\.md", not the project-relative path/,
    ],
    ["qa", { ...qa, evidence: "a.txt" }, {}, /filled by --evidence-file only.*Fields of qa:/],
    [
      "proof",
      works,
      { "evidence-file": src },
      /put what was shown in the "shown" field.*Fields of proof:/,
    ],
    ["proof", { result: "none" }, { "evidence-file": src }, /removes the evidence folder/],
    ["contract", contract, { "evidence-file": src }, /contract takes no evidence file/],
    [
      "qa",
      { ...qa, tree: "x".repeat(201) },
      { "evidence-file": src },
      /"tree" is 201 characters.*Fields of qa:/,
    ],
    ["qa", qa, { "evidence-file": path.join(dir, "missing.txt") }, /does not exist.*Fields of qa:/],
    ["qa", [1], {}, /not a JSON object.*Fields of qa:/],
  ];
  for (const [kind, fields, extra, rx] of cases) {
    const fake = fakeGh();
    const r = record(kind, fields, fake, dir, extra);
    assert.match(r.error ?? "", rx, kind);
    assert.deepEqual(writes(fake.calls), [], kind);
    assert.equal(existsSync(path.join(dir, ".xenomoon")), false, kind);
    assert.deepEqual(r.lines, [], kind);
  }
});

// ── fix round 1 (#114): evidence keyed by repository, contract provenance by its mark ──────

/** A source file outside the project. @param {string} text */
const sourceIn = (text) => {
  const p = path.join(mkdtempSync(path.join(tmpdir(), "record-src-")), "out.txt");
  writeFileSync(p, text);
  return p;
};

test("evidence: the folder is keyed by repository AND issue — a proof none on o/second#7 leaves the evidence of o/first#7", () => {
  const d = project();
  const fake = fakeGh();
  const at = (/** @type {string} */ repo) => path.join(d, ".xenomoon", "evidence", repo, "7");
  cmdAttempt(
    ["7"],
    {
      result: "failed",
      repo: "o/first",
      "evidence-file": sourceIn("first out\n"),
      hypothesis: "h",
      conclusion: "c",
    },
    { gh: fake.gh, cwd: d, now: new Date("2026-11-29T15:00:00Z"), log: () => {} },
  );
  assert.equal(readdirSync(at("o__first")).length, 1);
  const post = fake.calls.filter((c) => c.args.includes("POST")).at(-1);
  assert.match(bodyOf(post), /\.xenomoon\/evidence\/o__first\/7\//);
  const second = record("proof", { result: "none" }, fake, d, { repo: "o/second" });
  assert.equal(second.error, undefined);
  assert.match(second.lines[0] ?? "", /evidence folder: 0 file\(s\) removed$/);
  assert.equal(readdirSync(at("o__first")).length, 1, "o/first#7 kept");
  const first = record("proof", { result: "none" }, fake, d, { repo: "O/First" });
  assert.match(first.lines[0] ?? "", /evidence folder: 1 file\(s\) removed$/);
  assert.equal(existsSync(at("o__first")), false);
});

test("a --repo with no evidence folder is refused: thrown, no gh call, no .xenomoon", () => {
  for (const repo of ["o/../x", "o/r/x", "o r/x", "a__b/r"]) {
    const d = project();
    const fake = fakeGh();
    const r = record("qa", qa, fake, d, { repo, "evidence-file": sourceIn("x") });
    assert.match(String(r.error), /not owner\/name.*Pass the repository as owner\/name/, repo);
    assert.match(String(r.error), /Nothing was written/, repo);
    assert.deepEqual(fake.calls, [], `${repo}: no gh call`);
    assert.equal(existsSync(path.join(d, ".xenomoon")), false, `${repo}: nothing saved`);
  }
});

test("contract: a HAND-WRITTEN body in the shape of a contract (the seven labels in order) is kept; only a body with the contract mark is not", () => {
  const hand = [
    "What: x",
    "Why: y",
    "Done when: z",
    "Not in scope: n",
    "How far: merged",
    "Proof: p",
    'Business rules: "r"',
  ].join("\n");
  const fake = fakeGh({ body: hand });
  assert.equal(
    record("contract", contract, fake, answerHowFar(project(), "merged")).error,
    undefined,
  );
  const kept = fake.calls.filter((c) => c.args.includes("POST")).map(bodyOf);
  assert.equal(kept.length, 1, "the hand-written body is kept once");
  assert.ok(kept[0]?.startsWith(markOf("original")));
  assert.match(kept[0] ?? "", /^> What: x$/m);
  const edit = fake.calls.find((c) => c.args[0] === "issue" && c.args[1] === "edit");
  const written = edit?.input ?? "";
  assert.ok(written.endsWith(`\n${markOf("contract")}`), "the contract carries its mark last");
  const again = fakeGh({ body: written });
  assert.equal(
    record("contract", contract, again, answerHowFar(project(), "merged")).error,
    undefined,
  );
  assert.equal(again.calls.filter((c) => c.args.includes("POST")).length, 0, "not kept");
});
