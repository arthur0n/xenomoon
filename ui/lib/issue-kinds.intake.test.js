// The intake body and the prd comment (#114 delivery c), from ./issue-kinds.body.js through the
// one table of ./issue-kinds.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkRecord, modeOf, renderRecord } from "./issue-kinds.js";
import { kindOf, markOf } from "./issue-texts.js";
import { isContract } from "../server/cli/issuekit-record.js";

const intake = () => ({
  whatHappened: "the stats page is blank\nafter a session",
  expected: "the session is listed",
  steps: ["finish a session", "open Stats"],
  area: "signed-in user, Stats screen",
  env: "local dev",
});

test("intake: the body of today's intake template, then the note, then the intake mark as its LAST line", () => {
  assert.equal(modeOf("intake"), "body");
  const text = renderRecord("intake", intake(), { issue: 114 });
  assert.equal(
    text,
    [
      "**What happened:** the stats page is blank",
      "after a session",
      "**Expected:** the session is listed",
      "**Steps to reproduce:**",
      "1. finish a session",
      "2. open Stats",
      "**Account / area:** signed-in user, Stats screen",
      "**Env:** local dev",
      "",
      "> Filed from raw notes.",
      "<!-- issuekit:record kind=intake -->",
    ].join("\n"),
  );
  assert.equal(kindOf(text), null, "the mark is the last line, not the first");
});

test("intake: optional lines left out; only what happened is required", () => {
  const text = renderRecord("intake", { whatHappened: "it breaks" }, { issue: 1 });
  assert.equal(
    text,
    "**What happened:** it breaks\n\n> Filed from raw notes.\n<!-- issuekit:record kind=intake -->",
  );
  const r = checkRecord("intake", { expected: "x" }, { issue: 1 });
  assert.match(r.error ?? "", /^intake: the required field "whatHappened" is missing: give it/);
});

test("intake: the contract command takes an intake body for an original text, never for a contract", () => {
  const body = renderRecord("intake", intake(), { issue: 7 });
  assert.equal(isContract(body), false);
  assert.equal(isContract(`${body}\n`), false);
  const contract = renderRecord(
    "contract",
    {
      what: "w",
      why: "y",
      doneWhen: ["d"],
      notInScope: "n",
      howFar: "merged",
      proof: "p",
      businessRules: ['"r"'],
    },
    { issue: 7 },
  );
  assert.equal(isContract(contract), true);
});

test("intake: the contract's guards — How far, PRD link, heading, fence, comment mark — and the limits", () => {
  /** @type {Array<[Record<string, unknown>, RegExp]>} */
  const cases = [
    [
      { whatHappened: "a\nHow far: go live" },
      /"whatHappened" has a line that reads as a "How far:"/,
    ],
    [
      { expected: "a\n**PRD:** design/x.md" },
      /"expected" has a line starting with "\*\*PRD:\*\*".*--kind prd/,
    ],
    [{ area: "# Area" }, /"area" has a line starting with "#"/],
    [{ steps: ["## Steps"] }, /"steps" has a line starting with "#"/],
    [{ whatHappened: "a\n```" }, /"whatHappened" has a fence line/],
    [{ env: "<!-- x" }, /"env" contains "<!--": remove it/],
    [{ whatHappened: "a\nb\nc\nd" }, /"whatHappened" is 4 lines long, over the limit of 3/],
    [
      { steps: ["1", "2", "3", "4", "5", "6", "7"] },
      /"steps" is 7 lines long, over the limit of 6/,
    ],
    [{ steps: ["a\nb"] }, /"steps" entry 1 is more than one line/],
    [{ area: "a".repeat(151) }, /"area" is 151 characters long, over the limit of 150/],
    [
      {
        whatHappened: "a".repeat(500),
        expected: "e".repeat(300),
        steps: Array.from({ length: 6 }, () => "s".repeat(140)),
        area: "r".repeat(150),
        env: "v".repeat(150),
        changes: Array.from({ length: 8 }, () => "c".repeat(149)),
      },
      /intake: the rendered text is \d+ characters long, over the limit of 3300/,
    ],
  ];
  for (const [patch, rx] of cases) {
    const r = checkRecord("intake", { ...intake(), ...patch }, { issue: 1 });
    assert.equal(Object.keys(r).join(), "error", JSON.stringify(patch));
    assert.match(r.error ?? "", rx);
  }
});

test("intake: every field at its line limit fits the whole limit of 25 lines (16, and 9 of changes, #331)", () => {
  const max = {
    whatHappened: "a\nb\nc",
    expected: "e\nf",
    steps: ["1", "2", "3", "4", "5", "6"],
    area: "r",
    env: "v",
    changes: Array.from({ length: 8 }, (_, i) => `f${i}.js — c`),
  };
  assert.deepEqual(checkRecord("intake", max, { issue: 1 }), {});
  const text = renderRecord("intake", max, { issue: 1 });
  assert.equal(text.split("\n").filter((l) => l.trim()).length, 25);
});
const prd = () => ({
  prd: "design/stats-page.md",
  acceptance: ["GET /stats returns 200 with the session", "[human check] the list reads well"],
});

test("prd: mark, heading, the PRD path in backticks, the Acceptance list; mode replace", () => {
  assert.equal(modeOf("prd"), "replace");
  const text = renderRecord("prd", prd(), { issue: 114 });
  assert.equal(
    text,
    [
      markOf("prd"),
      "## 📄 PRD — #114",
      "",
      "**PRD:** `design/stats-page.md`",
      "",
      "**Acceptance:**",
      "- GET /stats returns 200 with the session",
      "- [human check] the list reads well",
    ].join("\n"),
  );
  assert.equal(kindOf(text), "prd");
});

test("prd: the largest legal prd fits its whole limit (14 lines, 2500 chars)", () => {
  const max = {
    prd: `design/${"p".repeat(190)}.md`,
    acceptance: Array.from({ length: 10 }, () => "a".repeat(200)),
  };
  assert.deepEqual(checkRecord("prd", max, { issue: 999999 }), {});
  const text = renderRecord("prd", max, { issue: 999999 });
  assert.equal(text.split("\n").filter((l) => l.trim()).length, 14);
  assert.ok([...text].length <= 2500);
});

test("prd: a path that is not project-relative, or an acceptance off its shape, is refused", () => {
  /** @type {Array<[Record<string, unknown>, RegExp]>} */
  const cases = [
    [{ prd: "../x.md" }, /"prd" is "..\/x.md", not the project-relative path/],
    [{ prd: "design/../../x.md" }, /"prd" is .*no "\.\."/],
    [{ prd: "/etc/x.md" }, /"prd" is "\/etc\/x.md", not the project-relative path/],
    [{ prd: "~/x.md" }, /"prd" is "~\/x.md", not/],
    [{ prd: "design/a b.md" }, /"prd" is "design\/a b.md", not/],
    [{ prd: "design/`x`.md" }, /"prd" is .*not the project-relative path/],
    [{ prd: "design/x.md\nmore" }, /"prd" is "design\/x.md\nmore", not the project-relative path/],
    [
      { prd: `design/${"p".repeat(191)}.md` },
      /"prd" is 201 characters long, over the limit of 200/,
    ],
    [{ prd: undefined }, /the required field "prd" is missing: give it/],
    [{ acceptance: [] }, /the required field "acceptance" is missing: give it/],
    [{ acceptance: "one" }, /"acceptance" must be a list of one-line texts: pass an array/],
    [
      { acceptance: Array.from({ length: 11 }, () => "a") },
      /"acceptance" is 11 lines long, over the limit of 10/,
    ],
    [
      { acceptance: ["a".repeat(201)] },
      /"acceptance" entry 1 is .*not one line of at most 200 characters/,
    ],
    [{ acceptance: ["a\nb"] }, /"acceptance" entry 1 is more than one line/],
    [{ acceptance: ["```"] }, /"acceptance" has a fence line/],
    [{ acceptance: ["<!-- x"] }, /"acceptance" contains "<!--"/],
    [{ extra: "x" }, /"extra" is not a field of prd/],
  ];
  for (const [patch, rx] of cases) {
    const r = checkRecord("prd", { ...prd(), ...patch }, { issue: 1 });
    assert.equal(Object.keys(r).join(), "error", JSON.stringify(patch));
    assert.match(r.error ?? "", rx);
    assert.match(r.error ?? "", /^prd: /);
  }
});

test("prd: project-relative POSIX paths ending in .md pass; a tab, a CR, an empty or blank path, a . or .. segment, another character or ending are refused", () => {
  for (const p of [
    "design/a.md",
    "a.md",
    "design/sub/a-b_c.md",
    "design/a/b/c/d.md",
    "design/a..b.md",
    "design/v1.2.md",
  ])
    assert.deepEqual(checkRecord("prd", { ...prd(), prd: p }, { issue: 1 }), {}, p);
  for (const p of [
    "design/a\tb.md",
    "design/a\r.md",
    "",
    "   ",
    "design/a b.md",
    "./x.md",
    "design/./x.md",
    "design/../x.md",
    "..",
    "design/é.md",
    "design/x.txt",
    "design/x",
    "design//x.md",
    "design/x.md/",
  ]) {
    const r = checkRecord("prd", { ...prd(), prd: p }, { issue: 1 });
    assert.equal(Object.keys(r).join(), "error", JSON.stringify(p));
  }
});

test("prd: 10 entries and an entry of exactly 200 characters pass; a blank or CR entry is refused", () => {
  const ten = Array.from({ length: 10 }, () => "a");
  assert.deepEqual(checkRecord("prd", { ...prd(), acceptance: ten }, { issue: 1 }), {});
  assert.deepEqual(
    checkRecord("prd", { ...prd(), acceptance: ["é".repeat(200)] }, { issue: 1 }),
    {},
  );
  for (const bad of [[" "], [""], ["\t"], ["a\rb"]]) {
    const r = checkRecord("prd", { ...prd(), acceptance: bad }, { issue: 1 });
    assert.equal(Object.keys(r).join(), "error", JSON.stringify(bad));
  }
});

test("prd: a Windows drive path or a backslash is not a project-relative path, and the refusal says how to write it", () => {
  for (const p of ["C:\\x.md", "C:/x.md", "c:x.md", "design\\x.md", "\\\\host\\x.md"]) {
    const r = checkRecord("prd", { ...prd(), prd: p }, { issue: 1 });
    assert.equal(Object.keys(r).join(), "error", p);
    assert.match(
      r.error ?? "",
      /not the project-relative path .*no drive letter.*: write it as/,
      p,
    );
  }
});
