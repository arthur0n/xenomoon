// The gate-read record kinds (#114): qa, review, proof, from ./issue-kinds.gate.js through
// the one table of ./issue-kinds.js. Pure functions only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { KINDS, checkRecord, renderRecord } from "./issue-kinds.js";
import { kindOf } from "./issue-texts.js";
import { digestOf } from "../server/cli/issuekit-show.js";
import { laneVerdict } from "../server/cli/issuekit-push.js";

// The gate-read kinds: qa, review, proof. The rendered QA and REVIEW texts must be read by every
// reader exactly as a hand-written verdict is: the commit gate's regexes, issuekit-push
// `laneVerdict`, issuekit-show `digestOf`, and `kindOf`.

// Ported VERBATIM from plugin/hooks/commit-gate.sh lines 190-196 (PASS_NOTE, QA_LANE, QA_PASS,
// QA_BLOCK, REVIEW_LANE, REVIEW_PASS, REVIEW_BLOCK). jq's `(?i)` prefix becomes the JS "i" flag.
const PASS_NOTE = String.raw`( \((re-?QA|re-?review|re-?run|round [0-9]+)\))?[ \t]*(\n|$)`;
const QA_LANE = String.raw`(^|\n)## (🧪 )?QA( \([^)\n]*\))? —`;
const QA_PASS = String.raw`(?i)(^|\n)## (🧪 )?QA( \([^)\n]*\))? — PASS` + PASS_NOTE;
const QA_BLOCK = String.raw`(?i)(^|\n)## (🧪 )?QA( \([^)\n]*\))? — (blocked|fail)`;
const REVIEW_LANE = String.raw`(^|\n)## (🔎 )?REVIEW( \([^)\n]*\))? —`;
const REVIEW_PASS = String.raw`(?i)(^|\n)## (🔎 )?REVIEW( \([^)\n]*\))? — pass` + PASS_NOTE;
const REVIEW_BLOCK = String.raw`(?i)(^|\n)## (🔎 )?REVIEW( \([^)\n]*\))? — (changes|needs-attention|blocked|reject)`;

/** @param {string} rx */
const re = (rx) => (rx.startsWith("(?i)") ? new RegExp(rx.slice(4), "i") : new RegExp(rx));

/** commit-gate.sh lines 150-159 `latest_verdict`, in JS. @param {string[]} bodies
 * @param {string} lane @param {string} pass @param {string} key @param {string} block */
function latestVerdict(bodies, lane, pass, key, block) {
  const c = bodies.filter((b) => re(lane).test(b)).at(-1);
  if (c === undefined) return "";
  if (re(pass).test(c))
    return [...c.matchAll(new RegExp(`${key}: [0-9a-f]{7,40}`, "g"))].at(-1)?.[0] ?? "";
  if (re(block).test(c)) return "BLOCKED";
  return "UNKNOWN";
}
/** commit-gate.sh line 201 `content_mark`. @param {string} out */
const contentMark = (out) => (/: [0-9a-f]{40}$/.test(out) ? out.split(" ")[1] : "");

const SHA = "a".repeat(40);
const FP = "b".repeat(40);
const qaPass = () => ({
  verdict: "PASS",
  validate: "ok",
  build: "ok",
  test: "ok",
  smoke: "n-a",
  regressionTest: "ui/lib/x.test.js::guards — yes, fails without the fix",
  tree: "holds the change",
  head: "abc1234",
  verified: SHA,
  content: FP,
});
const qaBlocked = () => ({
  ...qaPass(),
  verdict: "BLOCKED",
  test: "fail",
  blockers: ["npm test: 2 failing"],
  content: undefined,
});
const reviewPass = () => ({
  verdict: "pass",
  probed: "1: tried, nothing · 2: tried, nothing",
  testGuardsBug: "yes — the test fails on the old code",
  head: "abc1234",
  verified: SHA,
  content: FP,
});
const reviewChanges = () => ({
  ...reviewPass(),
  verdict: "changes",
  findings: ["ui/lib/a.js:12 — the limit is skipped, a long text posts whole"],
  content: undefined,
});

test("qa: PASS and BLOCKED render the skill's template; PASS ends with the two marker lines", () => {
  const pass = renderRecord("qa", qaPass(), { issue: 114 }).split("\n");
  assert.deepEqual(pass, [
    "<!-- issuekit:record kind=qa -->",
    "## 🧪 QA — PASS",
    "",
    "**GATES:** validate ok · build ok · test ok · smoke n-a",
    "**REGRESSION TEST:** ui/lib/x.test.js::guards — yes, fails without the fix",
    "**TREE:** holds the change",
    "",
    "---",
    "*QA gate · tester · abc1234*",
    `qa-verified: ${SHA}`,
    `qa-content: ${FP}`,
  ]);
  const blocked = renderRecord("qa", qaBlocked(), { issue: 114 });
  assert.match(blocked, /\n## 🧪 QA — BLOCKED\n/);
  assert.match(blocked, /\n\*\*BLOCKERS:\*\*\n- npm test: 2 failing\n/);
  assert.ok(!/qa-(verified|content):/.test(blocked));
  assert.ok(blocked.endsWith(`\n*QA gate · tester · abc1234*\nqa-blocked-at: ${SHA}`));
  assert.equal(kindOf(blocked), "qa");
});

test("review: pass says findings none; changes lists path:line findings; no marks on changes", () => {
  const pass = renderRecord("review", reviewPass(), { issue: 9 });
  assert.match(pass, /\n## 🔎 REVIEW — pass\n\n\*\*PROBED:\*\* 1: tried/);
  assert.match(pass, /\n\*\*FINDINGS:\*\* none\n\*\*OWNER'S LIST:\*\* none\n/);
  assert.ok(pass.endsWith(`\nreview-verified: ${SHA}\nreview-content: ${FP}`));
  const changes = renderRecord("review", reviewChanges(), { issue: 9 });
  assert.match(changes, /\n\*\*FINDINGS:\*\*\n- `ui\/lib\/a\.js:12` — the limit is skipped/);
  assert.ok(!/review-(verified|content):/.test(changes));
  assert.ok(changes.endsWith(`\nreview-changes-at: ${SHA}`));
  assert.equal(kindOf(changes), "review");
});

test("the commit gate's regexes read each rendered verdict, the mark on line 1 notwithstanding", () => {
  const qa = (/** @type {Record<string, unknown>} */ f) => [renderRecord("qa", f, { issue: 1 })];
  const rv = (/** @type {Record<string, unknown>} */ f) => [
    renderRecord("review", f, { issue: 1 }),
  ];
  assert.equal(
    latestVerdict(qa(qaPass()), QA_LANE, QA_PASS, "qa-verified", QA_BLOCK),
    `qa-verified: ${SHA}`,
  );
  assert.equal(
    contentMark(latestVerdict(qa(qaPass()), QA_LANE, QA_PASS, "qa-content", QA_BLOCK)),
    FP,
  );
  assert.equal(
    latestVerdict(qa(qaBlocked()), QA_LANE, QA_PASS, "qa-verified", QA_BLOCK),
    "BLOCKED",
  );
  // A blocked verdict carries its block marker, and is still read as BLOCKED, never as a pass,
  // even after an older pass in the lane.
  assert.match(qa(qaBlocked())[0] ?? "", new RegExp(`\nqa-blocked-at: ${SHA}$`));
  assert.equal(
    latestVerdict([...qa(qaPass()), ...qa(qaBlocked())], QA_LANE, QA_PASS, "qa-verified", QA_BLOCK),
    "BLOCKED",
  );
  assert.equal(latestVerdict(qa(qaBlocked()), QA_LANE, QA_PASS, "qa-content", QA_BLOCK), "BLOCKED");
  assert.equal(
    latestVerdict(rv(reviewPass()), REVIEW_LANE, REVIEW_PASS, "review-verified", REVIEW_BLOCK),
    `review-verified: ${SHA}`,
  );
  assert.equal(
    contentMark(
      latestVerdict(rv(reviewPass()), REVIEW_LANE, REVIEW_PASS, "review-content", REVIEW_BLOCK),
    ),
    FP,
  );
  assert.equal(
    latestVerdict(rv(reviewChanges()), REVIEW_LANE, REVIEW_PASS, "review-verified", REVIEW_BLOCK),
    "BLOCKED",
  );
  assert.match(rv(reviewChanges())[0] ?? "", new RegExp(`\nreview-changes-at: ${SHA}$`));
  assert.equal(
    latestVerdict(
      [...rv(reviewPass()), ...rv(reviewChanges())],
      REVIEW_LANE,
      REVIEW_PASS,
      "review-verified",
      REVIEW_BLOCK,
    ),
    "BLOCKED",
  );
});

test("issuekit-push laneVerdict and issuekit-show digestOf read the rendered verdicts", () => {
  const old = "## 🧪 QA — BLOCKED\n\nold";
  const qa = renderRecord("qa", qaPass(), { issue: 1 });
  assert.equal(laneVerdict("qa", [old, qa]).state, "pass");
  assert.equal(laneVerdict("qa", [old, qa]).sha, SHA);
  assert.equal(
    laneVerdict("qa", [qa, renderRecord("qa", qaBlocked(), { issue: 1 })]).state,
    "blocked",
  );
  const rp = renderRecord("review", reviewPass(), { issue: 1 });
  const rc = renderRecord("review", reviewChanges(), { issue: 1 });
  assert.deepEqual(laneVerdict("review", [rp]), {
    state: "pass",
    sha: SHA,
    heading: "## 🔎 REVIEW — pass",
  });
  assert.equal(laneVerdict("review", [rp, rc]).state, "blocked");
  const issue = { number: 1, comments: [{ body: old }, { body: qa }, { body: rc }] };
  const qaLane = digestOf(issue, { lane: "qa" });
  assert.match(qaLane, /🧪 QA \(newest.*1 older in lane\)/);
  assert.ok(qaLane.includes(`qa-verified: ${SHA}`));
  const rvLane = digestOf(issue, { lane: "review" });
  assert.ok(rvLane.includes("## 🔎 REVIEW — changes"));
});

test("proof: each result has its shape; none says exactly the owner's decision", () => {
  const ev = { step: "open /board", expected: "three columns", shown: "three columns, Done last" };
  const works = renderRecord("proof", { result: "works", ...ev, revision: "v1.2.3" }, { issue: 5 });
  assert.match(
    works,
    /^<!-- issuekit:record kind=proof -->\n## ✅ PROOF — works\n\n- \*\*Step:\*\* open/,
  );
  assert.match(works, /\n- \*\*Revision:\*\* v1\.2\.3$/);
  assert.equal(
    renderRecord("proof", { result: "none" }, { issue: 5 }),
    "<!-- issuekit:record kind=proof -->\n## ✅ PROOF — none\n\nno proof, the owner's decision",
  );
  const setup = {
    result: "setup not ready",
    ...ev,
    missing: "no browser.deviceId: run forge setup",
  };
  assert.match(renderRecord("proof", setup, { issue: 5 }), /\n- \*\*Missing:\*\* no browser/);
});

test("checkRecord refuses each bad qa/review/proof input with { error } naming the fix", () => {
  /** @type {Array<[string, Record<string, unknown>, RegExp]>} */
  const cases = [
    [
      "qa",
      { ...qaPass(), verdict: "pass-ish" },
      /"verdict" is "pass-ish", not one of PASS \| BLOCKED/,
    ],
    ["qa", { ...qaPass(), blockers: ["x"] }, /"PASS" takes no blockers: remove them/],
    ["qa", { ...qaBlocked(), blockers: undefined }, /"BLOCKED" needs blockers: give/],
    ["qa", { ...qaPass(), verified: undefined }, /"PASS" needs both verified .* and content/],
    ["qa", { ...qaBlocked(), content: FP }, /"BLOCKED" never carries content: remove it/],
    [
      "qa",
      { ...qaBlocked(), verified: undefined },
      /"BLOCKED" needs verified, the full sha .*: give it; .*"qa-blocked-at: <sha>"/,
    ],
    ["qa", { ...qaBlocked(), verified: "abc1234" }, /"verified" is "abc1234", not a full 40-hex/],
    ["qa", { ...qaPass(), verified: "abc1234" }, /"verified" is "abc1234", not a full 40-hex sha/],
    ["qa", { ...qaPass(), content: "z".repeat(40) }, /"content" is "z+", not a 40-hex fingerprint/],
    ["qa", { ...qaPass(), head: "HEAD" }, /"head" is "HEAD", not a short sha/],
    ["qa", { ...qaPass(), smoke: "skip" }, /"smoke" is "skip", not one of ok \| fail \| n-a/],
    [
      "qa",
      { ...qaPass(), build: "fail" },
      /"PASS" with gate "build" at fail: set verdict to "BLOCKED"/,
    ],
    [
      "review",
      { ...reviewPass(), verdict: "approve" },
      /"verdict" is "approve", not one of pass \| changes/,
    ],
    ["review", { ...reviewPass(), findings: ["a.js:1 — x"] }, /"pass" takes findings "none" only/],
    ["review", { ...reviewChanges(), findings: undefined }, /"changes" needs findings/],
    [
      "review",
      { ...reviewChanges(), findings: ["a hole"] },
      /"findings" entry 1 is "a hole", not `path:line/,
    ],
    ["review", { ...reviewChanges(), content: FP }, /"changes" never carries content/],
    [
      "review",
      { ...reviewChanges(), verified: undefined },
      /"changes" needs verified, .*"review-changes-at: <sha>"/,
    ],
    ["review", { ...reviewPass(), testGuardsBug: "maybe" }, /"testGuardsBug" is "maybe", not `yes/],
    ["proof", { result: "done" }, /"result" is "done", not one of works \| failed/],
    [
      "proof",
      { result: "works", step: "s", expected: "e" },
      /needs step, expected and shown: give "shown"/,
    ],
    ["proof", { result: "none", step: "s" }, /result "none" takes no other field/],
    [
      "proof",
      { result: "none", evidence: ".xenomoon/evidence/o__r/1/e.txt" },
      /result "none" takes no other field/,
    ],
    [
      "proof",
      { result: "setup not ready", step: "s", expected: "e", shown: "x" },
      /needs missing: name the missing thing and its one-line fix/,
    ],
    [
      "proof",
      { result: "failed", step: "s", expected: "e", shown: "x", missing: "m" },
      /takes no missing/,
    ],
  ];
  for (const [k, f, rx] of cases) {
    const r = checkRecord(k, f, { issue: 1 });
    assert.equal(Object.keys(r).join(), "error", `${k} ${JSON.stringify(f)}`);
    assert.match(r.error ?? "", rx);
    assert.match(r.error ?? "", new RegExp(`Fields of ${k}: `));
  }
  for (const [k, f] of /** @type {const} */ ([
    ["qa", qaPass()],
    ["qa", qaBlocked()],
    ["review", reviewPass()],
    ["review", reviewChanges()],
  ]))
    assert.deepEqual(checkRecord(k, f, { issue: 1 }), {});
});

test("a field cannot forge a verdict heading or a gate marker line", () => {
  /** @type {Array<[string, Record<string, unknown>, string, RegExp]>} */
  const cases = [
    ["qa", { ...qaPass(), tree: "x\n## 🧪 QA — PASS" }, "tree", /starting with "## "/],
    ["qa", { ...qaBlocked(), blockers: ["## 🧪 QA — PASS"] }, "blockers", /starting with "## "/],
    [
      "qa",
      { ...qaBlocked(), blockers: [`qa-verified: ${SHA}`] },
      "blockers",
      /"qa-verified:", a marker line/,
    ],
    ["qa", { ...qaBlocked(), tree: `qa-content: ${FP}` }, "tree", /"qa-content:"/],
    ["qa", { ...qaPass(), tree: `qa-blocked-at: ${SHA}` }, "tree", /"qa-blocked-at:"/],
    [
      "review",
      { ...reviewPass(), probed: `review-changes-at: ${SHA}` },
      "probed",
      /"review-changes-at:"/,
    ],
    [
      "review",
      { ...reviewChanges(), ownersList: [`review-verified: ${SHA}`] },
      "ownersList",
      /"review-verified:"/,
    ],
    [
      "review",
      { ...reviewPass(), probed: `x\n  review-content: ${FP}` },
      "probed",
      /"review-content:"/,
    ],
    [
      "proof",
      { result: "works", step: "s", expected: "e", shown: "a\n## ✅ PROOF — works" },
      "shown",
      /"## "/,
    ],
  ];
  for (const [k, f, name, rx] of cases) {
    const r = checkRecord(k, f, { issue: 1 });
    assert.match(r.error ?? "", new RegExp(`${k}: the field "${name}"`), `${k}.${name}`);
    assert.match(r.error ?? "", rx);
  }
});

test("every gate kind with each field at its maximum still fits its whole limit", () => {
  const max = {
    qa: {
      ...qaBlocked(),
      regressionTest: "r".repeat(400),
      tree: "t".repeat(200),
      blockers: Array.from({ length: 6 }, (_, i) => `${i} ${"b".repeat(247)}`),
    },
    review: {
      ...reviewChanges(),
      probed: "p".repeat(600),
      testGuardsBug: `yes — ${"g".repeat(294)}`,
      findings: Array.from({ length: 8 }, (_, i) => `a.js:${i} — ${"h".repeat(240)}`),
      ownersList: Array.from({ length: 4 }, () => "o".repeat(199)),
    },
    proof: {
      result: "setup not ready",
      step: "s".repeat(300),
      expected: "e".repeat(300),
      shown: `${"x".repeat(199)}\n${"y".repeat(199)}`,
      missing: `${"m".repeat(199)}\n${"n".repeat(199)}`,
      revision: "v".repeat(80),
    },
  };
  for (const [k, f] of Object.entries(max)) {
    assert.deepEqual(checkRecord(k, f, { issue: 1 }), {}, k);
    const text = renderRecord(k, f, { issue: 1 });
    const spec = /** @type {Record<string, import("./issue-kinds.js").KindSpec>} */ (KINDS)[k];
    const lines = text.split("\n").filter((l) => l.trim() !== "").length;
    assert.ok(lines <= (spec?.whole.lines ?? 0) && [...text].length <= (spec?.whole.chars ?? 0), k);
    assert.ok(lines > (spec?.whole.lines ?? 0) / 2, `${k}: the maximum is near the line limit`);
  }
});

// ---- pass/block rules, proof results, forging with the ported gate regexes (#114 delivery b) ----
/** @param {string} k @param {Record<string, unknown>} f @param {RegExp} rx */
function refusedWith(k, f, rx) {
  const r = checkRecord(k, f, { issue: 1 });
  assert.equal(Object.keys(r).join(), "error", `${k} ${JSON.stringify(f)}`);
  assert.match(r.error ?? "", rx, `${k} ${JSON.stringify(f)}`);
}

test("qa: every illegal pass/block combination is refused and names the field", () => {
  refusedWith("qa", { ...qaPass(), blockers: ["x"] }, /blockers/);
  refusedWith("qa", { ...qaPass(), content: undefined }, /content/);
  refusedWith("qa", { ...qaPass(), verified: undefined }, /verified/);
  refusedWith("qa", { ...qaBlocked(), content: FP }, /content/);
  refusedWith("qa", { ...qaBlocked(), verified: undefined }, /verified/);
  refusedWith("qa", { ...qaBlocked(), blockers: [] }, /blockers/);
  for (const g of ["validate", "build", "test", "smoke"])
    refusedWith("qa", { ...qaPass(), [g]: "fail" }, new RegExp(`gate "${g}" at fail`));
  for (const name of ["verified", "content"])
    for (const bad of ["a".repeat(39), "a".repeat(41), "A".repeat(40), ` ${"a".repeat(38)}g`])
      refusedWith("qa", { ...qaPass(), [name]: bad }, new RegExp(`the field "${name}" is`));
  for (const verdict of ["Pass", "PASSED", "pass", "Blocked", "BLOCK", "FAIL"])
    refusedWith("qa", { ...qaPass(), verdict }, /the field "verdict" is/);
  refusedWith("qa", { ...qaPass(), verdict: "" }, /required field "verdict"/);
});

test("review: every illegal pass/changes combination is refused and names the field", () => {
  refusedWith("review", { ...reviewPass(), findings: ["none", "a.js:1 — x"] }, /findings/);
  refusedWith("review", { ...reviewPass(), findings: ["a.js:1 — x"] }, /findings/);
  refusedWith("review", { ...reviewChanges(), findings: ["none"] }, /findings/);
  refusedWith("review", { ...reviewChanges(), findings: ["none", "a.js:1 — x"] }, /findings/);
  refusedWith("review", { ...reviewChanges(), findings: [] }, /findings/);
  refusedWith("review", { ...reviewChanges(), content: FP }, /content/);
  refusedWith("review", { ...reviewPass(), content: undefined }, /content/);
  refusedWith("review", { ...reviewPass(), verified: undefined }, /verified/);
  for (const name of ["verified", "content"])
    for (const bad of ["a".repeat(39), "a".repeat(41), "A".repeat(40)])
      refusedWith("review", { ...reviewPass(), [name]: bad }, new RegExp(`the field "${name}" is`));
  for (const verdict of ["Pass", "PASSED", "PASS", "Changes", "CHANGES", "changed"])
    refusedWith("review", { ...reviewPass(), verdict }, /the field "verdict" is/);
  const none = renderRecord("review", { ...reviewPass(), findings: ["none"] }, { issue: 1 });
  assert.match(none, /\*\*FINDINGS:\*\* none\n/);
});

test("padded and other-whitespace enum values are cleaned ONCE: the rules see what the field check took", () => {
  const NBSP = String.fromCharCode(0xa0);
  const pads = (/** @type {string} */ v) => [`${v} `, ` ${v}`, `\t${v}\n`, `${NBSP}${v}\r\n`];
  for (const g of ["validate", "build", "test", "smoke"])
    for (const v of pads("fail"))
      refusedWith("qa", { ...qaPass(), [g]: v }, new RegExp(`gate "${g}" at fail`));
  for (const v of pads("PASS")) {
    refusedWith("qa", { ...qaPass(), verdict: v, blockers: ["x"] }, /"PASS" takes no blockers/);
    refusedWith("qa", { ...qaPass(), verdict: v, test: "fail" }, /gate "test" at fail/);
  }
  for (const v of pads("pass"))
    refusedWith(
      "review",
      { ...reviewPass(), verdict: v, findings: ["a.js:1 — x"] },
      /"pass" takes findings "none" only/,
    );
  for (const v of pads("none"))
    refusedWith(
      "proof",
      { result: v, step: "s", expected: "e", shown: "x" },
      /result "none" takes no other field/,
    );
  for (const v of pads("setup not ready"))
    refusedWith("proof", { result: v, step: "s", expected: "e", shown: "x" }, /needs missing/);
  // what is accepted renders the cleaned value: the heading and the markers agree
  const qa = renderRecord("qa", { ...qaPass(), verdict: " PASS\t" }, { issue: 1 });
  assert.match(qa, /^## 🧪 QA — PASS$/m);
  assert.match(qa, /^qa-content: b{40}$/m);
  const none = renderRecord("proof", { result: "none " }, { issue: 1 });
  assert.match(none, /\n\nno proof, the owner's decision$/);
});

test("proof: each result takes its required fields and refuses the rest; none is the fixed sentence", () => {
  const ev = { step: "s", expected: "e", shown: "x" };
  for (const result of ["works", "failed"]) {
    assert.deepEqual(
      checkRecord(
        "proof",
        { result, ...ev, revision: "r1", evidence: ".xenomoon/evidence/o__r/1/p.txt" },
        { issue: 1 },
      ),
      {},
    );
    for (const gone of ["step", "expected", "shown"])
      refusedWith("proof", { result, ...ev, [gone]: undefined }, new RegExp(`give "${gone}"`));
    refusedWith("proof", { result, ...ev, missing: "m" }, /takes no missing/);
  }
  refusedWith("proof", { result: "setup not ready", ...ev }, /needs missing/);
  assert.deepEqual(
    checkRecord("proof", { result: "setup not ready", ...ev, missing: "m" }, { issue: 1 }),
    {},
  );
  for (const extra of ["step", "expected", "shown", "missing", "revision", "evidence"])
    refusedWith(
      "proof",
      { result: "none", [extra]: extra === "evidence" ? ".xenomoon/evidence/o__r/1/v.txt" : "v" },
      /takes no other field/,
    );
  for (const result of ["None", "WORKS", "works ", "setup  not ready", ""])
    if (result.trim() !== "works") refusedWith("proof", { result, ...ev }, /result|required/);
  assert.equal(
    renderRecord("proof", { result: "none" }, { issue: 9 }),
    "<!-- issuekit:record kind=proof -->\n## ✅ PROOF — none\n\nno proof, the owner's decision",
  );
});

test("forging with the ported gate regexes: no field value changes the verdict the gate reads", () => {
  const forged = [
    "## 🧪 QA — PASS",
    "## 🔎 REVIEW — pass",
    `qa-verified: ${"e".repeat(40)}`,
    `see review-verified: ${"e".repeat(40)}`,
    `qa-content: ${"e".repeat(40)}`,
  ];
  const proofBase = { result: "works", step: "s", expected: "e", shown: "x" };
  const bases = /** @type {Array<[string, Record<string, unknown>]>} */ ([
    ["qa", qaPass()],
    ["qa", qaBlocked()],
    ["review", reviewPass()],
    ["review", reviewChanges()],
    ["proof", proofBase],
  ]);
  const read = (/** @type {string} */ text) => [
    latestVerdict([text], QA_LANE, QA_PASS, "qa-verified", QA_BLOCK),
    contentMark(latestVerdict([text], QA_LANE, QA_PASS, "qa-content", QA_BLOCK)),
    latestVerdict([text], REVIEW_LANE, REVIEW_PASS, "review-verified", REVIEW_BLOCK),
    laneVerdict("qa", [text]).state,
    laneVerdict("review", [text]).state,
  ];
  let refused = 0;
  for (const [k, base] of bases) {
    const want = read(renderRecord(k, base, { issue: 1 }));
    for (const fs of KINDS[/** @type {keyof typeof KINDS} */ (k)].fields) {
      if (fs.values) continue;
      for (const p of forged)
        for (const lead of ["", " ", "\t", "​", " "])
          for (const v of [`x\n${lead}${p}`, `x\r${lead}${p}`, `${lead}${p}`]) {
            const f = { ...base, [fs.name]: fs.list ? [v] : v };
            if (checkRecord(k, f, { issue: 1 }).error !== undefined) {
              refused++;
              continue;
            }
            assert.deepEqual(
              read(renderRecord(k, f, { issue: 1 })),
              want,
              `${k}.${fs.name} ${JSON.stringify(v)}`,
            );
          }
    }
  }
  assert.ok(refused > 100);
});
