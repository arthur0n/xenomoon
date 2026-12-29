// `issuekit record --kind qa|review` checks a pass against the unit tests the Design names (#241):
// the file is in the judged folder, a QA pass says it "ran green", a Review pass that it "covers the
// change"; none with a reason, an old Design and no Design need nothing. `unitTestRefusal` with fake
// reads, then `cmdRecord` in a tmp project whose board holds the Design (a fake gh answers).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync, realpathSync, symlinkSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { boardIsOf, unitTestRefusal } from "./issuekit-record.tests.js";
import { cmdRecord } from "./issuekit-record.js";
import { parseObject } from "./issuekit-lib.js";
import { renderDesign } from "../../lib/issue-texts.js";
import { checkRecord, renderRecord } from "../../lib/issue-kinds.js";
import { asProjectServer } from "../core/gh-identity-test-support.js";

after(asProjectServer("acme-bot"));

const PROOF = "For this change, prove it works with npm test.";
const NAMED = `unit test: new ui/a.test.js, existing ui/b.test.js. ${PROOF}`;
const SHA = "a".repeat(40);
const QA = { verdict: "PASS", validate: "ok", build: "ok", test: "ok", smoke: "n-a",
  regressionTest: "a.test.js::x — yes", tree: "holds the change", head: "aaaaaaa", verified: SHA, content: SHA }; // prettier-ignore
const REVIEW = { verdict: "pass", probed: "the diff", findings: ["none"], testGuardsBug: "yes — red before",
  head: "aaaaaaa", verified: SHA, content: SHA }; // prettier-ignore
const GREEN = ["ui/a.test.js — ran green", "ui/b.test.js — ran green"];
const COVERS = ["ui/a.test.js — covers the change", "ui/b.test.js — covers the change"];

/** @typedef {import("../../lib/types.js").Task} Task */
/** A flow task of #7 on the board with `line` as its Design's "Test and proof". @param {string} line */
const board = (line) => [{ id: "t1", kind: "flow", status: "open", title: "#7 · QA", flow: { issue: "7", at: "qa", design: { lines: { test: line } } } }]; // prettier-ignore

/** unitTestRefusal for #7 with the board Design `line`, the files in `have`.
 * @param {string} kind @param {Record<string, unknown>} fields @param {string | null} line
 * @param {{ have?: string[], read?: () => ({ body?: string | null } | { error: string }), own?: string | null, others?: string[] }} [o] */
const refusal = (kind, fields, line, o = {}) =>
  unitTestRefusal({
    kind, fields, issue: "7",
    board: () => (line === null ? [] : /** @type {Task[]} */ (/** @type {unknown} */ (board(line)))),
    readDesign: o.read ?? (() => ({ body: null })),
    scope: () => ({ root: "/wt", own: o.own ?? null, others: o.others ?? [] }),
    exists: (f) => (o.have ?? ["ui/a.test.js", "ui/b.test.js"]).includes(f),
  }); // prettier-ignore

test("a QA pass with every named test said to run green and present passes; so does a Review that covers it", () => {
  assert.equal(refusal("qa", { ...QA, unitTest: GREEN }, NAMED), null);
  assert.equal(refusal("review", { ...REVIEW, unitTest: COVERS }, NAMED), null);
});

test('a QA pass without "ran green" for a named test is refused, and says how to repair', () => {
  const e = refusal("qa", { ...QA, unitTest: [GREEN[0]] }, NAMED) ?? "";
  assert.match(e, /names the unit test ui\/b\.test\.js \(existing\) and this qa pass does not say it ran green/); // prettier-ignore
  assert.ok(e.includes('"unitTest": ["ui/b.test.js — ran green"]'), e);
  assert.match(refusal("qa", QA, NAMED) ?? "", /ui\/a\.test\.js \(new\)/);
});

test('a Review pass without "covers the change" is refused', () => {
  const e = refusal("review", REVIEW, NAMED) ?? "";
  assert.match(e, /this review pass does not say it covers the change/);
});

test("a QA pass whose named file is missing is refused; a moved test given with instead of passes", () => {
  const e = refusal("qa", { ...QA, unitTest: GREEN }, NAMED, { have: ["ui/a.test.js"] }) ?? "";
  assert.match(e, /^the unit test ui\/b\.test\.js is not in \/wt: .*— ran green — instead of ui\/b\.test\.js: <why>/); // prettier-ignore
  const moved = [GREEN[0], "ui/c.test.js — ran green — instead of ui/b.test.js: split by area"];
  assert.equal(refusal("qa", { ...QA, unitTest: moved }, NAMED, { have: ["ui/a.test.js", "ui/c.test.js"] }), null); // prettier-ignore
});

test("none with a reason, an old Design, no Design and a blocking verdict need nothing", () => {
  assert.equal(refusal("qa", QA, `unit test: none, text only. ${PROOF}`), null);
  assert.equal(refusal("review", REVIEW, `unit tests. ${PROOF}`), null);
  assert.equal(refusal("qa", QA, null), null);
  const blocked = { ...QA, verdict: "BLOCKED", blockers: ["x"] };
  assert.equal(refusal("qa", blocked, NAMED), null);
  assert.equal(refusal("proof", { result: "works" }, NAMED), null);
});

test("no board Design: the Design comment on the issue is read; a failed read refuses the pass", () => {
  const lines = { ui: "x", api: "x", server: "x", db: "x", external: "x", deploy: "x", test: NAMED, notDelivered: "none" }; // prettier-ignore
  const body = renderDesign({ lines, slices: [{ n: 1, title: "T", text: "t", done: false }], approvedAt: "" }, { issue: 7 }); // prettier-ignore
  assert.match(refusal("qa", QA, null, { read: () => ({ id: "1", body }) }) ?? "", /ui\/a\.test\.js \(new\)/); // prettier-ignore
  assert.equal(refusal("qa", { ...QA, unitTest: GREEN }, null, { read: () => ({ id: "1", body }) }), null); // prettier-ignore
  const e = refusal("qa", QA, null, { read: () => ({ error: "gh failed" }) }) ?? "";
  assert.match(e, /^the Design of #7 could not be read to check its unit test \(gh failed\)/);
});

test("in a workspace of several repos, a test of another repo is left to that repo's record", () => {
  const line = `unit test: new alpha-app/ui/a.test.js, new alpha-site/ui/s.test.js. ${PROOF}`;
  const o = { own: "alpha-app", others: ["alpha-site"], have: ["ui/a.test.js"] };
  assert.equal(refusal("qa", { ...QA, unitTest: ["alpha-app/ui/a.test.js — ran green"] }, line, o), null); // prettier-ignore
  assert.match(refusal("qa", QA, line, o) ?? "", /alpha-app\/ui\/a\.test\.js/);
});

test("the unitTest field takes only its form, and the record shows it as UNIT TEST", () => {
  assert.match(checkRecord("qa", { ...QA, unitTest: ["ui/a.test.js — passed"] }, { issue: 7 }).error ?? "", /unitTest/); // prettier-ignore
  assert.match(checkRecord("review", { ...REVIEW, unitTest: GREEN }, { issue: 7 }).error ?? "", /covers the change/); // prettier-ignore
  assert.match(renderRecord("qa", { ...QA, unitTest: GREEN }, { issue: 7 }), /\*\*UNIT TEST:\*\*\n- ui\/a\.test\.js — ran green\n/); // prettier-ignore
  assert.match(renderRecord("review", { ...REVIEW, unitTest: COVERS }, { issue: 7 }), /\*\*UNIT TEST:\*\*\n- ui\/a\.test\.js — covers the change\n/); // prettier-ignore
});

/** A board whose #7 is on the small route (#324): no Design. */
const smallBoard = () => /** @type {Task[]} */ (/** @type {unknown} */ ([{ id: "t1", kind: "flow", status: "in_progress", title: "#7 · Review", flow: { issue: "7", at: "review", route: "small" } }])); // prettier-ignore
/** unitTestRefusal for #7 on the small route. @param {string} kind @param {Record<string, unknown>} fields */
const small = (kind, fields) =>
  unitTestRefusal({ kind, fields, issue: "7", board: smallBoard, readDesign: () => ({ body: null }), scope: () => ({ root: "/wt", own: null, others: [] }), exists: (f) => ["ui/a.test.js", "ui/a.js", "tests/login.py"].includes(f) }); // prettier-ignore

test("small route: the named file must be a test file; a source file is refused and none — why is offered", () => {
  assert.match(small("qa", { ...QA, unitTest: ["ui/a.js — ran green"] }) ?? "", /^ui\/a\.js is not a test file .*\["none — <why>"\]/); // prettier-ignore
  assert.equal(small("review", { ...REVIEW, unitTest: ["tests/login.py — covers the change"] }), null); // prettier-ignore
  assert.equal(small("qa", { ...QA, unitTest: ["ui/a.test.js — ran green"] }), null);
});

test("small route: a QA or Review pass names its unit test or says why none; both ways pass, silence is refused", () => {
  assert.match(small("qa", QA) ?? "", /#7 is on the small route, so this qa pass names its unit test or says why there is none: give "unitTest": \["<file> — ran green"\] or \["none — <why>"\]/); // prettier-ignore
  assert.match(small("review", REVIEW) ?? "", /review pass names its unit test/);
  assert.equal(small("qa", { ...QA, unitTest: ["ui/a.test.js — ran green"] }), null);
  assert.equal(small("review", { ...REVIEW, unitTest: ["none — a text change, no behaviour"] }), null); // prettier-ignore
  assert.match(small("qa", { ...QA, unitTest: ["ui/x.test.js — ran green"] }) ?? "", /ui\/x\.test\.js is not in \/wt/); // prettier-ignore
  assert.equal(
    small("qa", { ...QA, verdict: "BLOCKED", blockers: ["x"] }),
    null,
    "a block needs nothing",
  );
  assert.equal(checkRecord("qa", { ...QA, unitTest: ["none — text only"] }, { issue: 7 }).error, undefined); // prettier-ignore
  assert.match(checkRecord("qa", { ...QA, unitTest: ["none"] }, { issue: 7 }).error ?? "", /none — <why>/); // prettier-ignore
});

test("a Design that names a test is not answered by none", () => {
  assert.match(refusal("qa", { ...QA, unitTest: ["none — no test needed"] }, NAMED) ?? "", /names the unit test ui\/a\.test\.js/); // prettier-ignore
});

test("a review over 20 changed lines needs the reviewer's line on the size; the record shows the count and the line", () => {
  const pass = { ...REVIEW, unitTest: ["none — text only"] };
  assert.equal(checkRecord("review", { ...pass, changedLines: "20" }, { issue: 7 }).error, undefined); // prettier-ignore
  assert.match(checkRecord("review", { ...pass, changedLines: "21" }, { issue: 7 }).error ?? "", /21 changed lines, over 20 for a small change: give "sizeNote"/); // prettier-ignore
  const sized = { ...pass, changedLines: "21", sizeNote: "one line over, still one small fix" };
  assert.equal(checkRecord("review", sized, { issue: 7 }).error, undefined);
  const text = renderRecord("review", sized, { issue: 7 });
  assert.match(
    text,
    /\*\*CHANGED LINES:\*\* 21\n\*\*SIZE:\*\* one line over, still one small fix\n/,
  );
});

// ── through the command ─────────────────────────────────────────────────────────

const ROOT = realpathSync(testTempDir("ik-tests-"));
mkdirSync(path.join(ROOT, ".xenomoon"), { recursive: true });
mkdirSync(path.join(ROOT, "ui"));
writeFileSync(path.join(ROOT, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "acme-bot", commitEmail: "dev@example.invalid" } })); // prettier-ignore
writeFileSync(path.join(ROOT, ".issuekit.json"), JSON.stringify({ repo: "octo/app" }));
writeFileSync(path.join(ROOT, ".xenomoon", "tasks.json"), JSON.stringify(board(NAMED)));
writeFileSync(path.join(ROOT, "ui", "a.test.js"), "");

/** Run `issuekit record 7 --kind qa` in the tmp project; the refusal, or what was posted.
 * @param {Record<string, unknown>} fields */
function record(fields) {
  let posted = 0;
  /** @type {import("./issuekit-record.js").GhFn} */
  const gh = (args, opts) => {
    if (args.includes("POST") && parseObject(opts?.input ?? "")) posted += 1;
    return { status: 0, out: JSON.stringify({ id: 901 }), err: "" };
  };
  try {
    cmdRecord(["7"], { kind: "qa", "from-file": "-" }, { gh, cwd: ROOT, log: () => {}, readInput: () => JSON.stringify(fields) }); // prettier-ignore
  } catch (e) {
    return { error: /** @type {Error} */ (e).message, posted };
  }
  return { posted };
}

test("a given file must be a regular file inside the judged root: ../, absolute, a folder and an escaping link are refused, plain and instead of", () => {
  const outside = realpathSync(testTempDir("ik-out-"));
  writeFileSync(path.join(outside, "x.test.js"), "");
  symlinkSync(path.join(outside, "x.test.js"), path.join(ROOT, "ui", "link.test.js"));
  mkdirSync(path.join(ROOT, "ui", "dir.test.js"));
  const rel = path.relative(ROOT, path.join(outside, "x.test.js"));
  const real = (/** @type {Record<string, unknown>} */ fields) =>
    unitTestRefusal({ kind: "qa", fields, issue: "7", board: () => /** @type {Task[]} */ (/** @type {unknown} */ (board("unit test: new ui/a.test.js."))), readDesign: () => ({ body: null }), scope: () => ({ root: ROOT, own: null, others: [] }) }); // prettier-ignore
  /** @type {[string, string][]} */
  const cases = [[rel, "leads outside"], [path.join(outside, "x.test.js"), "absolute path"], ["ui/dir.test.js", "not a regular file"], ["ui/link.test.js", "leads outside"]]; // prettier-ignore
  for (const [f, why] of cases) {
    assert.match(real({ ...QA, unitTest: [`${f} — ran green — instead of ui/a.test.js: moved`] }) ?? "", new RegExp(`is not a file inside .*${why}`), f); // prettier-ignore
    const plain = unitTestRefusal({ kind: "qa", fields: { ...QA, unitTest: [`${f} — ran green`] }, issue: "7", board: () => /** @type {Task[]} */ (/** @type {unknown} */ (board(`unit test: new ${f}.`))), readDesign: () => ({ body: null }), scope: () => ({ root: ROOT, own: null, others: [] }) }); // prettier-ignore
    if (!f.includes("..") && !path.isAbsolute(f)) assert.match(plain ?? "", new RegExp(why), f); // the Design refuses ../ and absolute names itself
  }
  assert.equal(real({ ...QA, unitTest: ["ui/a.test.js — ran green"] }), null);
});

test("with --repo naming another repository the board's Design (same number) is not used; the project's own repo uses it", () => {
  assert.equal(boardIsOf({}, ROOT, "octo/app"), true);
  assert.equal(boardIsOf({ repo: "octo/app" }, ROOT, "octo/app"), true);
  assert.equal(boardIsOf({ repo: "octo/other" }, ROOT, "octo/other"), false);
  // Through the command: the board names a missing file; the other repo's issue has no Design.
  let posted = 0;
  /** @type {import("./issuekit-record.js").GhFn} */
  const gh = (args, opts) => {
    if (args.includes("POST") && parseObject(opts?.input ?? "")) posted += 1;
    return { status: 0, out: args.some((a) => a.endsWith("/comments")) && !args.includes("POST") ? "[[]]" : JSON.stringify({ id: 902 }), err: "" }; // prettier-ignore
  };
  writeFileSync(
    path.join(ROOT, ".xenomoon", "tasks.json"),
    JSON.stringify(board("unit test: new ui/none.test.js.")),
  );
  cmdRecord(["7"], { kind: "qa", "from-file": "-", repo: "octo/other" }, { gh, cwd: ROOT, log: () => {}, readInput: () => JSON.stringify(QA) }); // prettier-ignore
  assert.equal(posted, 1);
  writeFileSync(path.join(ROOT, ".xenomoon", "tasks.json"), JSON.stringify(board(NAMED)));
});

test("issuekit record writes the changed-line count on a small-route review and refuses one the agent gives", () => {
  writeFileSync(path.join(ROOT, ".xenomoon", "tasks.json"), JSON.stringify(smallBoard()));
  /** @type {string[]} */
  const bodies = [];
  /** @type {import("./issuekit-record.js").GhFn} */
  const gh = (args, opts) => {
    const b = /** @type {{ body?: string } | null} */ (parseObject(opts?.input ?? ""));
    if (args.includes("POST") && b?.body) bodies.push(b.body);
    return { status: 0, out: JSON.stringify({ id: 903 }), err: "" };
  };
  const fields = { ...REVIEW, unitTest: ["none — text only"] };
  // A fake git: one changed line, no commits (the count itself: issuekit-size.test.js).
  const git = (/** @type {string[]} */ args) => (args[0] === "rev-parse" ? ROOT : args[0] === "diff" ? "1\t0\ta.js" : ""); // prettier-ignore
  const run = (/** @type {Record<string, unknown>} */ f) => {
    cmdRecord(["7"], { kind: "review", "from-file": "-" }, { gh, cwd: ROOT, log: () => {}, readInput: () => JSON.stringify(f), size: { git, baseOf: () => "main" } }); // prettier-ignore
  };
  run(fields);
  assert.equal(bodies.length, 1);
  assert.match(bodies[0] ?? "", /\*\*CHANGED LINES:\*\* 1\n/);
  assert.throws(() => {
    run({ ...fields, changedLines: "3" });
  }, /"changedLines" is counted by issuekit.*Nothing was written\./);
  assert.equal(bodies.length, 1);
  writeFileSync(path.join(ROOT, ".xenomoon", "tasks.json"), JSON.stringify(board(NAMED)));
});

test("issuekit record refuses a QA pass whose named file is missing and writes nothing; with the files it writes", () => {
  const missing = record({ ...QA, unitTest: GREEN });
  assert.match(missing.error ?? "", /^record qa #7: the unit test ui\/b\.test\.js is not in .* Nothing was written\.$/); // prettier-ignore
  assert.equal(missing.posted, 0);
  writeFileSync(path.join(ROOT, "ui", "b.test.js"), "");
  assert.deepEqual(record({ ...QA, unitTest: GREEN }), { posted: 1 });
});
