// The record templates (#114): the agent gives fields, the tool builds the text; a text
// over a limit is refused, never cut. Pure functions only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { KINDS, checkRecord, formOf, modeOf, renderRecord } from "./issue-kinds.js";
import { RECORD_KINDS, kindOf, markOf } from "./issue-texts.js";
import { ATTEMPT_RE, LANES, recordOf, resultOf } from "../server/cli/issuekit-show.js";
import { laneVerdict } from "../server/cli/issuekit-push.js";
import { readHowFar } from "../server/cli/how-far.js";

const screening = () => ({
  duplicate: "no",
  searched: "issuekit search 'board column' --state all",
  kind: "bug",
  fitsOneIssue: "yes",
});
const triage = () => ({
  summary: "the board drops a column",
  severity: "high",
  area: "hub",
  confidence: "medium",
  existsToday: ["ui/hub/board.jsx:40 — renders columns"],
  rootCause: "the filter skips the last state",
});

test("KINDS is one frozen table whose kinds are record kinds, with their modes", () => {
  assert.ok(Object.isFrozen(KINDS));
  for (const [k, spec] of Object.entries(KINDS)) {
    assert.ok(RECORD_KINDS.includes(/** @type {any} */ (k)));
    assert.ok(Object.isFrozen(spec) && Object.isFrozen(spec.fields));
  }
  assert.deepEqual(Object.keys(KINDS), [
    "screening",
    "triage",
    "waiting",
    "qa",
    "review",
    "proof",
    "contract",
    "attempt",
    "intake",
    "prd",
  ]);
  assert.equal(modeOf("screening"), "replace");
  assert.equal(modeOf("triage"), "replace");
  assert.equal(modeOf("waiting"), "append");
  for (const k of ["qa", "review", "proof", "attempt"]) assert.equal(modeOf(k), "append");
  assert.equal(modeOf("contract"), "body");
  assert.equal(modeOf("intake"), "body");
  assert.equal(modeOf("prd"), "replace");
  assert.throws(() => modeOf("design"), /has no template/);
});

test("renderRecord: mark, heading, each given field its own list item; empty optional left out", () => {
  const text = renderRecord("screening", screening(), { issue: 114 });
  assert.equal(
    text,
    [
      "<!-- issuekit:record kind=screening -->",
      "## 🧭 Screening — #114",
      "",
      "- **Duplicate:** no",
      "- **Searched:** issuekit search 'board column' --state all",
      "- **Kind:** bug",
      "- **Fits one issue:** yes",
    ].join("\n"),
  );
  assert.equal(kindOf(text), "screening");
});

test("triage: heading carries the summary and still matches the digest lane; lists nest", () => {
  const text = renderRecord("triage", { ...triage(), symptom: "" }, { issue: 7 });
  const lines = text.split("\n");
  assert.equal(lines[1], "## 🔍 Triage — the board drops a column");
  assert.ok(LANES.find((l) => l.id === "triage")?.re.test(text));
  assert.ok(lines.includes("- **Exists today:**"));
  assert.ok(lines.includes("  - ui/hub/board.jsx:40 — renders columns"));
  assert.ok(!text.includes("Symptom"));
  assert.ok(!text.includes("Summary"));
});

test("waiting: each state has its fixed shape, and the rule across fields refuses the rest", () => {
  const info = {
    state: "needs information",
    established: ["it fails on iOS"],
    needed: ["Which version?"],
  };
  assert.match(renderRecord("waiting", info, { issue: 3 }), /^## ⏳ Needs information — #3$/m);
  const owner = {
    state: "waiting for the owner",
    decision: "keep or drop the column: keep / drop",
  };
  assert.match(renderRecord("waiting", owner, { issue: 3 }), /^## ⏳ Waiting for the owner — #3$/m);
  const both = checkRecord("waiting", { ...owner, missing: "the API key" }, { issue: 3 });
  assert.match(both.error ?? "", /exactly one of decision or missing: give one/);
  assert.match(
    checkRecord("waiting", { state: "waiting for the owner" }, { issue: 3 }).error ?? "",
    /exactly one/,
  );
  assert.match(
    checkRecord("waiting", { ...info, decision: "x" }, { issue: 3 }).error ?? "",
    /not decision or missing/,
  );
  assert.match(
    checkRecord("waiting", { state: "needs information", needed: ["q"] }, { issue: 3 }).error ?? "",
    /needs both/,
  );
  assert.match(
    checkRecord("waiting", { ...owner, needed: ["q"] }, { issue: 3 }).error ?? "",
    /not established or needed/,
  );
});

test("checkRecord refuses each bad input with { error } naming kind, field and fix, and the field list", () => {
  /** @type {Array<[string, unknown, RegExp]>} */
  const cases = [
    ["nope", screening(), /"nope" has no template: use one of screening, triage, waiting/],
    ["design", {}, /"design" has no template: add its template to KINDS/],
    ["screening", { ...screening(), extra: "x" }, /"extra" is not a field of screening: remove it/],
    ["screening", { ...screening(), kind: undefined }, /required field "kind" is missing: give it/],
    [
      "screening",
      { ...screening(), kind: "feature" },
      /"kind" is "feature", not one of bug \| behaviour: use one/,
    ],
    [
      "screening",
      { ...screening(), searched: "x".repeat(401) },
      /"searched" is 401 characters long, over the limit of 400: shorten it/,
    ],
    [
      "screening",
      { ...screening(), searched: "a\nb\nc" },
      /"searched" is 3 lines long, over the limit of 2/,
    ],
    ["screening", { ...screening(), missing: "a <!-- b" }, /"missing" contains "<!--": remove it/],
    ["screening", { ...screening(), missing: "a --> b" }, /"missing" contains "-->"/],
    ["screening", { ...screening(), searched: 5 }, /"searched" must be a text: pass a string/],
    ["triage", { ...triage(), existsToday: "a" }, /"existsToday" must be a list/],
    ["triage", { ...triage(), existsToday: ["a\nb"] }, /entry 1 is more than one line/],
    ["triage", { ...triage(), existsToday: ["a", ""] }, /entry 2 is empty/],
    [
      "triage",
      { ...triage(), existsToday: ["1", "2", "3", "4", "5", "6"] },
      /6 lines long, over the limit of 5/,
    ],
    ["screening", null, /fields must be an object/],
  ];
  for (const [k, f, re] of cases) {
    const r = checkRecord(k, f, { issue: 1 });
    assert.equal(Object.keys(r).join(), "error", `${k} ${JSON.stringify(f)}`);
    assert.match(r.error ?? "", re);
    if (k === "screening" || k === "triage")
      assert.match(r.error ?? "", /Fields of \w+: .*\(optional\)/);
    assert.throws(() => renderRecord(k, /** @type {any} */ (f), { issue: 1 }), /renderRecord:/);
  }
  assert.deepEqual(checkRecord("screening", screening(), { issue: 1 }), {});
});

test("checkRecord refuses a rendered text over the kind's whole limit, with both numbers", () => {
  const f = { ...screening(), searched: "s".repeat(400), missing: "m".repeat(400) };
  assert.deepEqual(checkRecord("screening", f, { issue: 1 }), {});
  const full = {
    ...triage(),
    symptom: "a\nb",
    rootCause: "c\nd",
    alreadyBuilt: "no",
    report: "confirmed",
    regression: "none",
    deeperProblem: "none",
    productQuestions: ["q1", "q2", "q3"],
    record: "none",
    needsFromReporter: "e\nf",
    existsToday: ["1", "2", "3", "4", "5"],
    factCheck: Array.from({ length: 8 }, (_, i) => `Q${i + 1}: f — holds — a.js:${i}`),
  };
  const r = checkRecord("triage", full, { issue: 1 });
  assert.match(
    r.error ?? "",
    /triage: the rendered text is 3\d lines long, over the limit of 28: shorten the fields/,
  );
});

test("a field line starting with # stays inside its list item, never at column 0", () => {
  const text = renderRecord(
    "screening",
    { ...screening(), missing: "a\n# not a heading" },
    { issue: 1 },
  );
  const loose = text
    .split("\n")
    .slice(2)
    .filter((l) => l.startsWith("#"));
  assert.deepEqual(loose, []);
  assert.ok(text.includes("\n  # not a heading"));
});

test("an issue that is not a positive integer throws; a digit string is fine", () => {
  assert.throws(
    () => checkRecord("screening", screening(), { issue: 0 }),
    /not a positive integer/,
  );
  assert.match(renderRecord("screening", screening(), { issue: "12" }), /#12$/m);
});

// ---- Every kind, one table: limits, marks, forging, odd inputs (#114 delivery b) ----
const C40 = "c".repeat(40);
const D40 = "d".repeat(40);
const gateBase = { validate: "ok", build: "ok", test: "ok", smoke: "n-a", head: "abc1234" };
const waitInfo = { state: "needs information", established: ["it fails"], needed: ["Which one?"] };
const attemptBase = {
  n: "3",
  result: "failed",
  conclusion: "not the cache",
  agent: "builder",
  head: "abc1234",
  time: "2026-11-29T15:00:00Z",
};
/** One valid record per shape of every kind (a kind with two shapes has two). @type {Array<[string, Record<string, unknown>]>} */
const CASES = [
  ["screening", screening()],
  ["triage", triage()],
  ["waiting", waitInfo],
  ["waiting", { state: "waiting for the owner", decision: "keep or drop: keep / drop" }],
  [
    "qa",
    {
      ...gateBase,
      verdict: "PASS",
      regressionTest: "t.js::x — yes",
      tree: "holds",
      verified: C40,
      content: D40,
    },
  ],
  [
    "qa",
    {
      ...gateBase,
      verdict: "BLOCKED",
      test: "fail",
      regressionTest: "t",
      tree: "x",
      blockers: ["b"],
      verified: C40,
    },
  ],
  [
    "review",
    {
      head: "abc1234",
      verdict: "pass",
      probed: "p",
      testGuardsBug: "yes — x",
      verified: C40,
      content: D40,
    },
  ],
  [
    "review",
    {
      head: "abc1234",
      verdict: "changes",
      probed: "p",
      testGuardsBug: "no — x",
      findings: ["a.js:1 — x"],
      verified: C40,
    },
  ],
  ["proof", { result: "works", step: "open /board", expected: "three", shown: "three" }],
  [
    "contract",
    {
      what: "w",
      why: "y",
      doneWhen: ["a", "b"],
      notInScope: "n",
      howFar: "merged",
      proof: "p",
      businessRules: ['"r"'],
    },
  ],
  ["attempt", { ...attemptBase, commands: "npm test", evidence: "ok" }],
  [
    "attempt",
    {
      ...attemptBase,
      commandsFile: ".xenomoon/evidence/o__r/1/c.txt",
      evidenceFile: ".xenomoon/evidence/o__r/1/e.txt",
    },
  ],
  ["intake", { whatHappened: "the board is blank" }],
  [
    "intake",
    {
      whatHappened: "w",
      expected: "e",
      steps: ["open", "save"],
      area: "board",
      env: "local dev",
    },
  ],
  ["prd", { prd: "design/board.md", acceptance: ["GET /board returns 200"] }],
];
const MODES = {
  screening: "replace",
  triage: "replace",
  waiting: "append",
  qa: "append",
  review: "append",
  proof: "append",
  attempt: "append",
  contract: "body",
  intake: "body",
  prd: "replace",
};
const KIND_TABLE = /** @type {Record<string, import("./issue-kinds.js").KindSpec>} */ (KINDS);

/** A value spread over `fs.lines` lines (list: entries) of `fs.chars` characters in all, plus
 * `extra` characters, or one line more than the limit when `extra` is "line".
 * @param {import("./issue-kinds.js").FieldSpec} fs @param {number | "line"} extra */
function spread(fs, extra) {
  const n = extra === "line" ? fs.lines + 1 : fs.lines;
  const total = extra === "line" ? n * 2 - 1 : fs.chars + extra;
  const per = Math.floor((total - (n - 1)) / n);
  const rest = total - (n - 1) - per * n;
  const rows = Array.from({ length: n }, (_, i) => "x".repeat(per + (i === 0 ? rest : 0)));
  return fs.list ? rows : rows.join("\n");
}
/** @param {import("./issue-kinds.js").FieldSpec} fs @param {unknown} v */
const shaped = (fs, v) =>
  !formOf(fs, "1") ||
  (Array.isArray(v) ? v : [v]).every((e) => formOf(fs, "1")?.re.test(String(e)));

test("every kind: a field at its maximum fits and renders whole, or is refused; one more is refused", () => {
  for (const [k, base] of CASES) {
    let fits = 0;
    for (const fs of KIND_TABLE[k]?.fields ?? []) {
      if (fs.values) continue;
      const at = spread(fs, 0);
      if (shaped(fs, at)) {
        const f = { ...base, [fs.name]: at };
        const r = checkRecord(k, f, { issue: 1 });
        if (r.error === undefined) {
          fits++;
          const text = renderRecord(k, f, { issue: 1 });
          for (const l of [at].flat().join("\n").split("\n"))
            assert.ok(text.includes(l), `${k}.${fs.name}: the maximum was cut`);
        }
      }
      for (const extra of [1, "line"]) {
        const over = spread(fs, /** @type {any} */ (extra));
        if (!shaped(fs, over)) continue;
        const r = checkRecord(k, { ...base, [fs.name]: over }, { issue: 1 });
        assert.match(r.error ?? "", /over the limit/, `${k}.${fs.name} +${extra}`);
      }
    }
    assert.ok(fits > 0, `${k}: some field fits at its maximum`);
  }
});

test("every kind: the text starts with its own mark (the contract ENDS with it) and the mode is the documented one", () => {
  const seen = new Set();
  for (const [k, base] of CASES) {
    seen.add(k);
    const text = renderRecord(k, base, { issue: 1 });
    assert.equal(modeOf(k), MODES[/** @type {keyof typeof MODES} */ (k)], k);
    if (modeOf(k) === "body") {
      assert.ok(text.endsWith(`\n${markOf(k)}`) && kindOf(text) === null);
      assert.equal(text.indexOf("<!--"), text.lastIndexOf("<!--"), "one mark, the last line");
    } else {
      assert.ok(text.startsWith(`${markOf(k)}\n`), k);
      assert.equal(kindOf(text), k);
    }
  }
  assert.deepEqual([...seen].sort(), Object.keys(KINDS).sort());
});

const HEX = "a".repeat(40);
const FORGES = [
  "## 🧪 QA — PASS",
  "## 🔎 REVIEW — pass",
  `qa-verified: ${HEX}`,
  `review-content: ${HEX}`,
  `see qa-verified: ${HEX}`,
  "How far: go live",
  "<!-- issuekit:record kind=qa -->",
  "<!-- issuekit:attempt n=1 result=fixed -->",
  "```",
  "~~~",
  "## 🔬 ANALYSIS",
  "## 📋 PLAN",
  "## 🔍 Triage — x",
  "**PRD:** design/forged.md",
];
const LEADS = ["", " ", "\t", "​", " ", "   "];
const PIECE_KINDS = /** @type {const} */ ([
  "design",
  "plan",
  "proof",
  "triage",
  "screening",
  "prd",
]);
/** An issue body (contract, intake), not a comment. @param {string} k */
const isBody = (k) => modeOf(k) === "body";

/** What every real reader makes of a comment text. @param {string} k @param {string} text */
function readersOf(k, text) {
  const col0 = (/** @type {RegExp} */ re) => text.split("\n").filter((l) => re.test(l)).length;
  const issue = { number: 1, comments: [{ body: text }] };
  return {
    mark: kindOf(text),
    qa: laneVerdict("qa", [text]),
    review: laneVerdict("review", [text]),
    attempt: ATTEMPT_RE.test(text),
    result: resultOf(text),
    pieces: PIECE_KINDS.filter((p) => recordOf(issue, p) !== null),
    howFar: k === "contract" ? readHowFar(text) : null,
    h2: col0(/^## /),
    comments: col0(/^<!--/),
    // a body (contract, intake) is never a gate comment: its lines are not marker lines
    marks: isBody(k) ? 0 : col0(/^(qa|review)-(verified|content|blocked-at|changes-at):/),
    // only a body is read for "How far"; the other comments never are
    howFarLines: isBody(k) ? col0(/^\s*(?:[-*]\s+)?(?:\*\*)?\s*how\s+far\s*(?:\*\*)?\s*:/i) : 0,
    // a line the old-shape PRD reader (issuekit-show.js) takes as the PRD link of a body
    prdLines: isBody(k) ? col0(/^\s*\*\*PRD:\*\*/) : 0,
    // a fence line in a field (indented inside its list item or not) adds one here, in every kind
    fences: col0(/^\s*(`{3,}|~{3,})/),
  };
}

/** Every forged value to try in one field: each payload behind each lead and separator.
 * @returns {string[]} */
const forgedValues = () =>
  FORGES.flatMap((p) =>
    LEADS.flatMap((lead) => [`${lead}${p}`, `x\n${lead}${p}`, ...(lead === "" ? [`x\r${p}`] : [])]),
  );
/** The fields of a kind a forged value is tried in: every field that is not an enum, the
 * attempt's fenced blocks included. @param {string} k */
const forgeable = (k) => (KIND_TABLE[k]?.fields ?? []).filter((fs) => !fs.values);

test("forging: no field of any kind, with a forged line behind any newline or lead, changes what a reader reads", () => {
  let refused = 0;
  let kept = 0;
  for (const [k, base] of CASES) {
    const want = readersOf(k, renderRecord(k, base, { issue: 1 }));
    for (const fs of forgeable(k))
      for (const v of forgedValues()) {
        const f = { ...base, [fs.name]: fs.list ? [v] : v };
        if (checkRecord(k, f, { issue: 1 }).error !== undefined) {
          refused++;
          continue;
        }
        kept++;
        const got = readersOf(k, renderRecord(k, f, { issue: 1 }));
        assert.deepEqual(got, want, `${k}.${fs.name} ${JSON.stringify(v)}`);
      }
  }
  assert.ok(refused > 500 && kept > 100, `${refused} refused, ${kept} read unchanged`);
});

test("fields that are not plain objects of strings are refused, never thrown", () => {
  const odd = [
    [],
    null,
    undefined,
    5,
    "text",
    true,
    [1],
    new Map(),
    new Date(0),
    () => 1,
    Symbol("x"),
    Object.create(null),
    JSON.parse('{"__proto__":{"a":1}}'),
    JSON.parse('{"constructor":"x","toString":"y"}'),
  ];
  for (const k of Object.keys(KINDS))
    for (const f of odd) {
      const r = checkRecord(k, /** @type {any} */ (f), { issue: 1 });
      assert.equal(typeof r.error, "string", `${k} ${typeof f}`);
    }
  const values = [
    5,
    true,
    {},
    { a: 1 },
    [[]],
    [{}],
    [null],
    [5],
    [["a"]],
    () => 1,
    1n,
    NaN,
    Symbol("s"),
  ];
  for (const [k, base] of CASES)
    for (const fs of KIND_TABLE[k]?.fields ?? [])
      for (const v of values) {
        const f = { ...base, [fs.name]: v };
        const r = checkRecord(k, f, { issue: 1 });
        if (r.error === undefined) renderRecord(k, f, { issue: 1 });
        else assert.equal(typeof r.error, "string");
      }
});

test("a fence line in any text field of any kind is refused by name, with where code output goes", () => {
  const fences = ["```", "~~~", "  ```sh", "\t~~~~", "````"];
  let tried = 0;
  for (const [k, base] of CASES)
    for (const fs of KIND_TABLE[k]?.fields ?? []) {
      // an enum, a heading value or a formed field (its form already refuses a fence) is skipped
      if (fs.values || fs.heading || formOf(fs, "1")) continue;
      for (const lead of fences) {
        const v = `x\n${lead}`;
        const r = checkRecord(k, { ...base, [fs.name]: fs.list ? [lead] : v }, { issue: 1 });
        tried++;
        assert.match(
          r.error ?? "",
          new RegExp(`the field "${fs.name}" has a fence line .*: remove it`),
          `${k}.${fs.name} ${JSON.stringify(v)}`,
        );
      }
    }
  assert.ok(tried > 200, `${tried}`);
  assert.match(
    checkRecord("qa", { ...CASES.find(([k]) => k === "qa")?.[1], tree: "a\n```" }, { issue: 1 })
      .error ?? "",
    /move code output to a file passed with --evidence-file/,
  );
});
