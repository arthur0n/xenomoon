// The digest's SHAPE, tested without gh: an issue node in, the compact view out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { digestOf, capped, recordOf, pieceOf, pieceFlag } from "./issuekit-show.js";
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
    () => pieceFlag({ piece: "proof" }),
    /--piece must be one of: contract\|design\|plan \(got "proof"\)/,
  );
  assert.throws(() => pieceFlag({ piece: true }), /--piece must be one of: contract\|design\|plan/);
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
    "<!-- issuekit:record kind=proof -->\nunknown kind",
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
  const pieces = /must be one of: contract\|design\|plan/;
  for (const piece of [
    "proof",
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
    for (const piece of ["contract", "design", "plan"])
      assert.throws(
        () => pieceFlag({ piece, ...extra }),
        /--piece \(contract\|design\|plan\) prints one piece whole and does not combine with --digest or --lane/,
      );
  // an unknown piece is reported before the combination
  assert.throws(() => pieceFlag({ piece: "proof", digest: true }), /got "proof"/);
  // other flags do not matter
  assert.equal(pieceFlag({ piece: "contract", repo: "a/b" }), "contract");
});
