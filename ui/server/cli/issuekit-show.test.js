// The digest's SHAPE, tested without gh: an issue node in, the compact view out.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  digestOf,
  capped,
  isAttempt,
  printAttempts,
  recordOf,
  resultOf,
  pieceOf,
  pieceFlag,
  PIECES,
} from "./issuekit-show.js";
import { renderRecord } from "../../lib/issue-kinds.js";
import { markOf, renderDesign, renderPlan } from "../../lib/issue-texts.js";

/** @param {string} body @param {string} [login] */
const c = (body, login = "bot") => ({ body, author: { login }, createdAt: "2026-09-01T10:00:00Z" });

const issue = () => ({
  number: 42,
  title: "thing breaks",
  state: "OPEN",
  url: "https://x/42",
  body: "symptom here",
  labels: [{ name: "qa:pass" }, "review:pass"],
  comments: [
    c("## 🔍 Triage — cause A"),
    c("## 🔬 ANALYSIS — v1\nold spec"),
    c("chatter"),
    c("## 🔬 ANALYSIS — REFINED\nnew spec\n\nfiles: a.ts"),
    c("## 🧪 QA — BLOCKED\nqa-blocked-at: 111"),
    c("## 🔎 CODEX REVIEW\nP2: x"),
    c("## 🔎 REVIEW — pass\nreview-verified: abc1234"),
    c("## 🧪 QA — PASS\nqa-verified: abc1234"),
    c("<!-- issuekit:attempt n=1 result=failed -->\ntried X"),
  ],
});

test("digest shows labels, body, the NEWEST comment per lane, both review lanes, attempts flagged", () => {
  const d = digestOf(issue());
  assert.match(d, /^#42 \[OPEN\] thing breaks {2}\{qa:pass, review:pass\}/);
  assert.match(d, /── body ──\n {2}\| symptom here/);
  assert.match(d, /🔬 ANALYSIS \(old ANALYSIS comment, newest, @bot 2026-09-01; 1 older in lane\)/);
  assert.match(d, /new spec/);
  assert.doesNotMatch(d, /old spec/);
  assert.match(d, /🧪 QA \(newest.*\n {2}\| ## 🧪 QA — PASS/);
  assert.doesNotMatch(d, /qa-blocked-at/);
  assert.match(d, /🔎 REVIEW \(newest/);
  assert.match(d, /🔎 EXTERNAL REVIEW \(newest/);
  assert.doesNotMatch(d, /PRE-PR/);
  assert.match(d, /issuekit attempts \(1\) ──\n {2}⚠ DO-NOT-RETRY @bot/);
  assert.match(
    d,
    /elided: 3 other comment\(s\), \d+ chars — full thread: gh issue view 42 --comments/,
  );
});

test("--lane prints only that lane, no body, no attempts", () => {
  const d = digestOf(issue(), { lane: "qa" });
  assert.match(d, /🧪 QA \(newest/);
  assert.doesNotMatch(d, /── body ──|ANALYSIS|attempts|EXTERNAL/);
  const r = digestOf(issue(), { lane: "review" });
  assert.match(r, /🔎 REVIEW \(newest/);
  assert.match(r, /🔎 EXTERNAL REVIEW \(newest/);
});

test("capped keeps head (40%) and tail (60%) and names the elision; --full lifts it", () => {
  const body = "H".repeat(500) + "M".repeat(500) + "T".repeat(500);
  const out = capped(body, 1000, "fetch-me");
  assert.ok(out.startsWith("H".repeat(400)));
  assert.ok(out.endsWith("T".repeat(500)));
  assert.match(out, /\[… 500 chars elided — full: fetch-me\]/);
  assert.equal(capped(body, 0, "x"), body);
  const big = { ...issue(), comments: [c("## 🔬 ANALYSIS\n" + "x".repeat(9000))] };
  assert.match(digestOf(big, { lane: "analysis" }), /chars elided/);
  assert.doesNotMatch(digestOf(big, { lane: "analysis", full: true }), /chars elided/);
  assert.doesNotMatch(digestOf(big, { lane: "analysis", cap: 20000 }), /chars elided/);
  // the overview caps every lane tighter than the lane's own cap — it answers "where is this issue"
  assert.match(digestOf(big), /\[… 7\d{3} chars elided/);
});

test("an empty thread is a digest too", () => {
  const d = digestOf({ number: 7, title: "t", state: "OPEN", comments: [] });
  assert.match(d, /🔬 ANALYSIS — none/);
  assert.match(d, /issuekit attempts \(0\)/);
  assert.doesNotMatch(d, /elided/);
});

const marked = () => ({
  ...issue(),
  comments: [
    c("## 📋 PLAN\nold plan"),
    ...issue().comments,
    c(`${markOf("design")}\n## 🔬 DESIGN — #42\nfirst design`),
    c(`${markOf("plan")}\n## 📋 PLAN — #42\nmarked plan`),
    c(`${markOf("design")}\n## 🔬 DESIGN — #42\nsecond design`),
    c("## 📋 PLAN — newer old plan"),
  ],
});

test("recordOf: the OLDEST marked comment first, else the NEWEST old-shape one, else null", () => {
  assert.match(recordOf(marked(), "design")?.body ?? "", /first design/);
  assert.match(recordOf(marked(), "plan")?.body ?? "", /marked plan/);
  assert.match(recordOf(issue(), "design")?.body ?? "", /new spec/);
  const old = { ...issue(), comments: [c("## PLAN\nv1"), c("## 📋 PLAN — v2")] };
  assert.match(recordOf(old, "plan")?.body ?? "", /v2/);
  assert.equal(recordOf(issue(), "plan"), null);
});

test("--piece prints one piece whole; the analysis lane shows the same Design", () => {
  const long = { ...issue(), body: "B".repeat(9000) };
  assert.equal(pieceOf(long, "contract"), `#42 thing breaks\n${"B".repeat(9000)}`);
  assert.match(
    pieceOf(marked(), "design"),
    /^<!-- issuekit:record kind=design -->\n## 🔬 DESIGN — #42\nfirst design$/,
  );
  assert.equal(pieceOf(issue(), "plan"), "no Plan on #42");
  assert.equal(pieceOf({ number: 7, comments: [] }, "design"), "no Design on #7");
  const lane = digestOf(marked(), { lane: "analysis" });
  assert.match(lane, /🔬 ANALYSIS \(approved Design, @bot/);
  assert.match(lane, /first design/);
  assert.doesNotMatch(lane, /second design|new spec/);
  assert.match(
    digestOf(marked()),
    /🔬 ANALYSIS \(approved Design.*\n {2}\| <!-- issuekit:record kind=design/,
  );
});

test("--piece refuses an unknown piece and --digest/--lane, naming the pieces", () => {
  assert.equal(pieceFlag({}), null);
  assert.equal(pieceFlag({ piece: "plan" }), "plan");
  assert.throws(
    () => pieceFlag({ piece: "qa" }),
    /--piece must be one of: contract\|design\|plan\|proof\|triage\|screening\|prd \(got "qa"\)/,
  );
  assert.throws(
    () => pieceFlag({ piece: true }),
    /--piece must be one of: contract\|design\|plan\|proof\|triage\|screening/,
  );
  assert.throws(
    () => pieceFlag({ piece: "design", digest: true }),
    /does not combine with --digest or --lane/,
  );
  assert.throws(
    () => pieceFlag({ piece: "design", lane: "qa" }),
    /does not combine with --digest or --lane/,
  );
});

const mk = (/** @type {string} */ kind, /** @type {string} */ text) =>
  c(`${markOf(kind)}\n## ${kind === "design" ? "🔬 DESIGN" : "📋 PLAN"} — #42\n${text}`);
const oldA = () => c("## 🔬 ANALYSIS — old\nold analysis text");

test("an old ANALYSIS before OR after the marked Design: the marked one wins in --piece design and in the analysis lane, the same comment", () => {
  for (const comments of [
    [oldA(), mk("design", "marked design text")],
    [mk("design", "marked design text"), oldA()],
  ]) {
    const node = { ...issue(), comments };
    const piece = pieceOf(node, "design");
    assert.match(piece, /marked design text/);
    assert.doesNotMatch(piece, /old analysis/);
    assert.equal(recordOf(node, "design")?.body?.trimEnd(), piece);
    const lane = digestOf(node, { lane: "analysis" });
    assert.match(lane, /🔬 ANALYSIS \(approved Design, @bot/);
    assert.match(lane, /marked design text/);
    assert.doesNotMatch(lane, /old analysis/);
    // the lane prints the very text --piece prints (indented), uncapped at this size
    assert.ok(
      lane.includes(
        piece
          .split("\n")
          .map((l) => `  | ${l}`)
          .join("\n"),
      ),
    );
    assert.match(lane, /elided: 1 other comment\(s\)/);
  }
});

test("a marked Plan is never the Design and a marked Design is never the Plan", () => {
  const onlyPlan = { ...issue(), comments: [mk("plan", "plan text")] };
  assert.equal(recordOf(onlyPlan, "design"), null);
  assert.equal(pieceOf(onlyPlan, "design"), "no Design on #42");
  assert.match(digestOf(onlyPlan, { lane: "analysis" }), /ANALYSIS — none/);
  assert.match(pieceOf(onlyPlan, "plan"), /plan text/);
  const onlyDesign = { ...issue(), comments: [mk("design", "design text")] };
  assert.equal(recordOf(onlyDesign, "plan"), null);
  assert.equal(pieceOf(onlyDesign, "plan"), "no Plan on #42");
  // with both marked, each kind gets its own; an old-shape comment of the other kind does not leak in
  const both = {
    ...issue(),
    comments: [oldA(), c("## 📋 PLAN\nold plan"), mk("plan", "P"), mk("design", "D")],
  };
  assert.match(pieceOf(both, "design"), /\nD$/);
  assert.match(pieceOf(both, "plan"), /\nP$/);
});

test("a comment that quotes the mark, or has it after other text, is not a record", () => {
  const notRecords = [
    `some text\n${markOf("design")}\n## DESIGN`,
    `> ${markOf("design")}\nquoted`,
    `${markOf("design")} trailing words\nbody`,
    `see ${markOf("design")}`,
    "<!-- issuekit:record kind=nosuch -->\nunknown kind",
    "<!-- issuekit:record kind=design -- >\nbroken",
  ];
  for (const body of notRecords) {
    const node = { ...issue(), comments: [c(body), oldA()] };
    assert.match(pieceOf(node, "design"), /old analysis text/, body);
    assert.equal(pieceOf({ ...node, comments: [c(body)] }, "design"), "no Design on #42", body);
    assert.equal(recordOf({ ...node, comments: [c(body)] }, "plan"), null, body);
  }
  // only blank space before the mark does not make it "other text"
  const lead = { ...issue(), comments: [c(`\n  ${markOf("plan")}\nplan after blank`)] };
  assert.match(pieceOf(lead, "plan"), /plan after blank/);
});

test("no comments, comments undefined and a comment with a null body: no throw, a clear answer", () => {
  const none = { number: 9, title: "t", state: "OPEN" };
  assert.equal(recordOf(none, "design"), null);
  assert.equal(recordOf({ ...none, comments: [] }, "plan"), null);
  assert.equal(pieceOf(none, "design"), "no Design on #9");
  assert.equal(pieceOf({ ...none, comments: [] }, "plan"), "no Plan on #9");
  assert.doesNotMatch(digestOf(none), /elided/);
  const nullBody = { ...none, comments: [/** @type {any} */ ({ body: null, author: null })] };
  assert.equal(recordOf(nullBody, "design"), null);
  assert.equal(pieceOf(nullBody, "design"), "no Design on #9");
  const d = digestOf(nullBody);
  assert.match(d, /ANALYSIS — none/);
  assert.match(d, /elided: 1 other comment\(s\), 0 chars/);
  const withMarked = { ...none, comments: nullBody.comments.concat(mk("design", "D")) };
  assert.match(pieceOf(withMarked, "design"), /\nD$/);
});

test("--piece contract with an empty, null or missing body, title or number prints what it has", () => {
  assert.equal(
    pieceOf({ number: 42, title: "thing breaks", body: "" }, "contract"),
    "#42 thing breaks\n",
  );
  assert.equal(
    pieceOf({ number: 42, title: "thing breaks", body: /** @type {any} */ (null) }, "contract"),
    "#42 thing breaks\n",
  );
  assert.equal(pieceOf({ number: 42, title: "thing breaks" }, "contract"), "#42 thing breaks\n");
  assert.equal(pieceOf({ title: /** @type {any} */ (null) }, "contract"), "#? \n");
  assert.equal(
    pieceOf({ number: 3, title: "t", body: "a\n\n  b  \n\n\n" }, "contract"),
    "#3 t\na\n\n  b",
  );
});

test("the overview with a marked Design: capped, titled as the lane, header says approved Design; an old comment alone says old", () => {
  const text = "x".repeat(4000);
  const node = { ...issue(), comments: [oldA(), mk("design", text), mk("plan", "p"), oldA()] };
  const len = (markOf("design") + "\n## 🔬 DESIGN — #42\n" + text).length;
  const all = digestOf(node);
  assert.match(all, /── 🔬 ANALYSIS \(approved Design, @bot 2026-09-01\) ──/);
  assert.doesNotMatch(all, /older in lane|old ANALYSIS comment/);
  assert.match(
    all,
    new RegExp(`\\[… ${len - 1500} chars elided — full: gh issue view 42 --comments\\]`),
  );
  assert.match(all, /\n {2}\| <!-- issuekit:record kind=design -->\n/);
  // the lane read is wider (8000): the same Design is not cut
  assert.doesNotMatch(digestOf(node, { lane: "analysis" }), /chars elided/);
  // the Plan and the two old comments are only counted
  assert.doesNotMatch(all, /marked plan|old analysis text/);
  assert.match(all, /elided: 3 other comment\(s\)/);
  const old = digestOf({ ...issue(), comments: [oldA()] });
  assert.match(old, /── 🔬 ANALYSIS \(old ANALYSIS comment, newest, @bot 2026-09-01\) ──/);
  assert.doesNotMatch(old, /approved Design/);
});

test("the other lanes read the same with marked Design and Plan comments in the thread; only the elided count grows", () => {
  const record = {
    lines: {
      ui: "u",
      api: "a",
      server: "s",
      db: "d",
      external: "e",
      deploy: "p",
      test: "t",
      notDelivered: "none",
    },
    slices: [{ n: 1, title: "S", text: "x", done: false }],
    approvedAt: "t0",
  };
  const dc = c(renderDesign(record, { issue: 42 }));
  const pc = c(renderPlan(record, { issue: 42 }));
  const base = issue();
  const base2 = {
    ...base,
    comments: [dc, ...base.comments.slice(0, 4), pc, ...base.comments.slice(4)],
  };
  const extra = dc.body.length + pc.body.length;
  /** @param {string} s */
  const parts = (s) => {
    const m = /\nelided: (\d+) other comment\(s\), (\d+) chars/.exec(s);
    return { rest: s.replace(/\n\nelided:.*$/, ""), n: Number(m?.[1]), chars: Number(m?.[2]) };
  };
  for (const lane of ["triage", "review", "qa", "attempts"]) {
    const a = parts(digestOf(base, { lane }));
    const b = parts(digestOf(base2, { lane }));
    assert.equal(b.rest, a.rest, lane);
    assert.equal(b.n, a.n + 2, lane);
    assert.equal(b.chars, a.chars + extra, lane);
    assert.doesNotMatch(b.rest, /DESIGN|PLAN — #42/, lane);
  }
  const qa = digestOf(base2, { lane: "qa" });
  assert.match(qa, /## 🧪 QA — PASS/);
  assert.doesNotMatch(qa, /DESIGN/);
});

test("--piece refuses every bad flag, each text naming the pieces", () => {
  const pieces = /must be one of: contract\|design\|plan\|proof\|triage\|screening\|prd \(/;
  for (const piece of [
    "qa",
    "Proof",
    "Design",
    "PLAN",
    "",
    " design",
    "design ",
    "all",
    "contract,design",
  ])
    assert.throws(
      () => pieceFlag({ piece }),
      (e) => {
        assert.ok(e instanceof Error);
        assert.match(e.message, pieces);
        assert.ok(e.message.includes(`(got "${piece}")`), e.message);
        assert.match(e.message, /issuekit show <#> --piece design/);
        return true;
      },
    );
  // a bare --piece (true) and --piece=false read as an empty piece
  for (const piece of [true, false]) assert.throws(() => pieceFlag({ piece }), /\(got ""\)/);
  for (const extra of [{ digest: true }, { lane: "qa" }, { digest: true, lane: "qa" }])
    for (const piece of PIECES)
      assert.throws(
        () => pieceFlag({ piece, ...extra }),
        /--piece \(contract\|design\|plan\|proof\|triage\|screening\|prd\) prints one piece whole and does not combine with --digest or --lane/,
      );
  // an unknown piece is reported before the combination
  assert.throws(() => pieceFlag({ piece: "qa", digest: true }), /got "qa"/);
  // other flags do not matter
  assert.equal(pieceFlag({ piece: "contract", repo: "a/b" }), "contract");
});

const SHA = "a".repeat(40);
const FP = "b".repeat(40);
/** @param {string} kind @param {Record<string, unknown>} f */
const rec = (kind, f) => c(renderRecord(kind, f, { issue: 42 }));
const proofOf = (/** @type {string} */ step) =>
  rec("proof", { result: "works", step, expected: "e", shown: "s" });
const triageOf = (/** @type {string} */ summary) =>
  rec("triage", { summary, severity: "high", area: "hub", confidence: "medium" });
const screeningOf = (/** @type {string} */ searched) =>
  rec("screening", { duplicate: "no", searched, kind: "bug", fitsOneIssue: "yes" });

test("--piece proof: the NEWEST marked Proof whole, else one line", () => {
  const last = proofOf("last step");
  const node = { ...issue(), comments: [proofOf("first step"), c("chatter"), last] };
  assert.equal(pieceOf(node, "proof"), last.body.trimEnd());
  assert.equal(recordOf(node, "proof"), last);
  assert.equal(pieceOf(issue(), "proof"), "no Proof on #42");
  assert.equal(pieceFlag({ piece: "proof" }), "proof");
});

test("--piece triage and screening: the OLDEST marked; triage falls back to the newest old Triage", () => {
  const node = {
    ...issue(),
    comments: [c("## 🔍 Triage — hand"), triageOf("first triage"), triageOf("second triage")],
  };
  assert.match(pieceOf(node, "triage"), /## 🔍 Triage — first triage/);
  assert.equal(pieceOf(issue(), "triage"), "## 🔍 Triage — cause A");
  const two = { ...issue(), comments: [c("## Triage — v1"), c("## 🔍 Triage — v2")] };
  assert.equal(pieceOf(two, "triage"), "## 🔍 Triage — v2");
  assert.equal(pieceOf({ number: 5, comments: [] }, "triage"), "no Triage on #5");
  const sc = { ...issue(), comments: [screeningOf("first search"), screeningOf("second search")] };
  assert.match(pieceOf(sc, "screening"), /first search/);
  assert.equal(pieceOf(issue(), "screening"), "no Screening on #42");
  // an old hand-written screening-like comment is not read: screening has no old shape
  assert.equal(
    pieceOf({ ...issue(), comments: [c("## 🧭 Screening — #42")] }, "screening"),
    "no Screening on #42",
  );
});

test("the triage lane shows the comment --piece triage picks; its header says which", () => {
  const node = {
    ...issue(),
    comments: [c("## 🔍 Triage — hand"), triageOf("marked one"), c("## 🔍 Triage — newer hand")],
  };
  const lane = digestOf(node, { lane: "triage" });
  assert.match(lane, /── 🔍 TRIAGE \(Triage record, @bot 2026-09-01\) ──/);
  assert.match(lane, /marked one/);
  assert.doesNotMatch(lane, /hand|older in lane/);
  assert.match(lane, /elided: 2 other comment\(s\)/);
  assert.match(digestOf(node), /── 🔍 TRIAGE \(Triage record/);
  const old = digestOf(
    { ...issue(), comments: [c("## Triage — a"), c("## 🔍 Triage — b")] },
    { lane: "triage" },
  );
  assert.match(
    old,
    /── 🔍 TRIAGE \(old Triage comment, newest, @bot 2026-09-01; 1 older in lane\) ──/,
  );
  assert.match(old, /Triage — b/);
});

test("rendered qa and review records show in their lanes as hand-written ones; proof and waiting in none, counted as elided", () => {
  const qa = (/** @type {string} */ tree) =>
    rec("qa", {
      verdict: "PASS",
      validate: "ok",
      build: "ok",
      test: "ok",
      smoke: "n-a",
      regressionTest: "t.test.js",
      tree,
      head: "abc1234",
      verified: SHA,
      content: FP,
    });
  const review = rec("review", {
    verdict: "pass",
    probed: "the lane",
    testGuardsBug: "yes — it does",
    head: "abc1234",
    verified: SHA,
    content: FP,
  });
  const waiting = rec("waiting", { state: "waiting for the owner", decision: "pick one" });
  const proof = proofOf("open it");
  const oldQa = qa("old tree");
  const recorded = [oldQa, review, qa("new tree"), proof, waiting];
  const hand = recorded.map((x) => c(x.body.split("\n").slice(1).join("\n")));
  /** @param {ReturnType<typeof c>[]} comments @param {string} lane */
  const view = (comments, lane) => digestOf({ ...issue(), comments }, { lane });
  for (const lane of ["qa", "review"]) {
    const r = view(recorded, lane);
    const h = view([...hand.slice(0, 3), proof, waiting], lane);
    // the same lane text once the mark line is taken out; the elided chars differ by the marks
    const same = (/** @type {string} */ t) =>
      t
        .replace(/<!-- issuekit:record kind=[a-z]+ -->\n {2}\| /g, "")
        .replace(/\d+ chars —/, "N chars —");
    assert.equal(same(r), same(h), lane);
  }
  assert.match(
    view(recorded, "qa"),
    /🧪 QA \(newest, @bot 2026-09-01; 1 older in lane\)[^]*new tree/,
  );
  assert.doesNotMatch(view(recorded, "qa"), /old tree/);
  assert.match(view(recorded, "review"), /🔎 REVIEW \(newest[^]*## 🔎 REVIEW — pass/);
  const all = digestOf({ ...issue(), comments: recorded });
  assert.doesNotMatch(all, /PROOF|⏳|Waiting for the owner/);
  const chars = [oldQa, proof, waiting].reduce((n, x) => n + x.body.length, 0);
  assert.match(all, new RegExp(`elided: 3 other comment\\(s\\), ${chars} chars`));
});

// ── fix round 1 (#114): one recogniser of an attempt comment ───────────────────────────────

const QUOTED = [
  markOf("original"),
  "**The original text of this issue**, kept in the thread:",
  "",
  "> <!-- issuekit:attempt n=99 result=fixed -->",
  "> ## 🔁 Attempt 99 — ✅ FIXED",
].join("\n");
const NEW_ATTEMPT = `${markOf("attempt")}\n<!-- issuekit:attempt n=2 result=partial -->\n## 🔁 Attempt 2`;

test("isAttempt: the record mark of kind attempt, or an unmarked comment with the marker at a line start; never a quoted or inline marker, never another kind", () => {
  const old = "<!-- issuekit:attempt n=1 result=failed -->\n## 🔁 Attempt 1 — ❌ FAILED";
  assert.equal(isAttempt(old), true, "old hand-written shape");
  assert.equal(isAttempt(`intro line\n${old}`), true, "old shape, marker on a later line start");
  assert.equal(isAttempt(NEW_ATTEMPT), true, "new shape");
  assert.equal(isAttempt(QUOTED), false, "kept original quoting an attempt");
  assert.equal(isAttempt("see <!-- issuekit:attempt n=3 result=fixed --> above"), false);
  assert.equal(isAttempt("> <!-- issuekit:attempt n=3 result=fixed -->"), false);
  assert.equal(isAttempt(`${markOf("qa")}\n<!-- issuekit:attempt n=3 result=fixed -->`), false);
  assert.equal(isAttempt(undefined), false);
  assert.equal(resultOf(`x <!-- issuekit:attempt n=3 result=fixed -->\n${old}`), "failed");
});

test("digest and printAttempts: a kept original that quotes an attempt marker is not an attempt (no KNOWN FIX)", () => {
  const node = { ...issue(), comments: [c(QUOTED), c(NEW_ATTEMPT)] };
  const view = digestOf(node, { lane: "attempts" });
  assert.match(view, /── issuekit attempts \(1\) ──/);
  assert.doesNotMatch(view, /KNOWN FIX/);
  /** @type {string[]} */
  const out = [];
  const log = console.log;
  console.log = (/** @type {unknown} */ l) => void out.push(String(l));
  try {
    printAttempts(node);
  } finally {
    console.log = log;
  }
  assert.doesNotMatch(out.join("\n"), /KNOWN FIX|n=99/);
  assert.match(out.join("\n"), /n=2 result=partial/);
});
