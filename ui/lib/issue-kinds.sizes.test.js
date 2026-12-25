// The sizes of the record texts: the ten sizes that grew pass at their size and are refused one
// character over, a few other limits stay, a Triage text with every field full passes, and the
// sizes the skills show the agents equal the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { KINDS, checkRecord, renderRecord } from "./issue-kinds.js";

/** @typedef {import("./issue-kinds.js").FieldSpec} FieldSpec */

const AT = { issue: 253 };
/** @type {Record<string, import("./issue-kinds.js").KindSpec | undefined>} */
const BY_NAME = KINDS;
/** @param {string} k @param {string} name @returns {FieldSpec} */
const spec = (k, name) => {
  const fs = BY_NAME[k]?.fields.find((f) => f.name === name);
  assert.ok(fs, `${k}.${name} exists`);
  return fs;
};

/** `n` parts of "x" joined by "\n", `chars` characters in all. @param {number} chars @param {number} n */
function parts(chars, n) {
  const room = chars - (n - 1);
  return Array.from({ length: n }, (_, i) =>
    "x".repeat(Math.floor(room / n) + (i < room % n ? 1 : 0)),
  );
}
/** A value that fills `fs` to `chars` characters over all its lines. @param {FieldSpec} fs @param {number} chars */
function fill(fs, chars) {
  if (fs.name === "factCheck")
    return parts(chars, fs.lines).map((p) => `Q1: ${p.slice(21)} — holds — a.js:1`);
  return fs.list ? parts(chars, fs.lines) : parts(chars, fs.lines).join("\n");
}

const BASE = {
  screening: { duplicate: "no", searched: "s", kind: "bug", fitsOneIssue: "yes" },
  triage: { summary: "s", severity: "low", area: "a", confidence: "low" },
  qa: {
    verdict: "BLOCKED",
    validate: "fail",
    build: "ok",
    test: "ok",
    smoke: "n-a",
    regressionTest: "r",
    tree: "t",
    blockers: ["validate fails"],
    head: "abcdef1",
    verified: "a".repeat(40),
  },
};

/** The ten grown sizes: [kind, field, lines, chars]. */
const GROWN = /** @type {const} */ ([
  ["triage", "existsToday", 9, 900],
  ["triage", "productQuestions", 5, 1200],
  ["triage", "rootCause", 2, 800],
  ["triage", "summary", 1, 150],
  ["triage", "area", 1, 70],
  ["screening", "missing", 2, 800],
  ["screening", "searched", 2, 500],
  ["qa", "regressionTest", 1, 600],
  ["qa", "tree", 1, 350],
]);

for (const [k, name, lines, chars] of GROWN) {
  test(`${k}.${name}: ${lines} lines and ${chars} characters pass, one character more is refused`, () => {
    const fs = spec(k, name);
    assert.deepEqual([fs.lines, fs.chars], [lines, chars]);
    const base = /** @type {Record<string, unknown>} */ (BASE[k]);
    assert.deepEqual(checkRecord(k, { ...base, [name]: fill(fs, chars) }, AT), {});
    const e = checkRecord(k, { ...base, [name]: fill(fs, chars + 1) }, AT).error ?? "";
    assert.match(
      e,
      new RegExp(`"${name}" is ${chars + 1} characters long, over the limit of ${chars}`),
    );
  });
}

test("the whole Triage text is 42 lines and 7200 characters", () => {
  assert.deepEqual(KINDS.triage.whole, { lines: 42, chars: 7200 });
});

test("other limits stay", () => {
  const sizes = (/** @type {string} */ k, /** @type {string} */ n) => {
    const fs = spec(k, n);
    return [fs.lines, fs.chars];
  };
  assert.deepEqual(sizes("triage", "symptom"), [2, 400]);
  assert.deepEqual(sizes("triage", "factCheck"), [8, 1600]);
  assert.deepEqual(sizes("waiting", "missing"), [2, 400]);
  assert.deepEqual(sizes("qa", "blockers"), [6, 1500]);
  assert.deepEqual(KINDS.screening.whole, { lines: 8, chars: 1500 });
  assert.deepEqual(KINDS.qa.whole, { lines: 21, chars: 4000 });
});

test("a Triage text with every field full passes: 42 lines, under 7200 characters", () => {
  /** @type {Record<string, unknown>} */
  const f = {};
  for (const fs of KINDS.triage.fields) {
    if (fs.values) f[fs.name] = fs.values.reduce((a, b) => (b.length > a.length ? b : a));
    else if (fs.saved) f[fs.name] = `.xenomoon/evidence/a__b/253/${"e".repeat(fs.chars - 35)}.txt`;
    else f[fs.name] = fill(fs, fs.chars);
  }
  assert.deepEqual(checkRecord("triage", f, AT), {});
  const text = renderRecord("triage", f, AT);
  const lines = text.split("\n").filter((l) => l.trim() !== "").length;
  assert.equal(lines, 42);
  const chars = [...text].length;
  assert.ok(chars <= 7200 && chars > 7100, `${chars} characters`);
});

/** The text fields of a kind: no fixed values, no saved path, no fixed one-line form.
 * @param {string} k */
const textFields = (k) =>
  (BY_NAME[k]?.fields ?? []).filter((fs) => !fs.values && !fs.saved && !(fs.form && !fs.list));

/** The part of `text` from the heading `from` to the next heading of the same level. */
function section(/** @type {string} */ text, /** @type {string} */ from) {
  const start = text.indexOf(from);
  assert.ok(start >= 0, `the heading "${from}" is in the skill`);
  const next = text.indexOf("\n## ", start + from.length);
  return text.slice(start, next < 0 ? undefined : next);
}

const SIZE = /`(\w+)`\s+\(at\s+most\s+(?:(\d+)\s+lines,\s+)?(\d+)\s+characters/g;
const skill = (/** @type {string} */ name) =>
  readFileSync(new URL(`../../plugin/skills/${name}/SKILL.md`, import.meta.url), "utf8");

/** @type {Array<[string, string, string]>} */
const SKILLS = [
  ["screening", "triage-method", "## Screening"],
  ["triage", "triage-method", "## Triage"],
  ["qa", "qa-method", "## 5. The comment"],
];
for (const [k, name, from] of SKILLS) {
  test(`the sizes ${name} shows for ${k} equal the code`, () => {
    const text = section(skill(name), from);
    const shown = new Map([...text.matchAll(SIZE)].map((m) => [m[1], m]));
    for (const fs of textFields(k)) {
      const m = shown.get(fs.name);
      assert.ok(m, `${name} names the size of ${k}.${fs.name}`);
      assert.deepEqual(
        [Number(m[2] ?? 1), Number(m[3] ?? 0)],
        [fs.lines, fs.chars],
        `${k}.${fs.name}`,
      );
    }
    for (const n of shown.keys())
      assert.ok(
        textFields(k).some((fs) => fs.name === n),
        `${n} is a text field of ${k}`,
      );
  });
}

test("triage-method shows the whole Triage size of the code", () => {
  const m = /whole\s+text\s+is\s+at\s+most\s+(\d+)\s+lines,\s+(\d+)\s+characters/.exec(
    section(skill("triage-method"), "## Triage"),
  );
  assert.ok(m, "the whole size is named");
  assert.deepEqual(
    [Number(m[1]), Number(m[2])],
    [KINDS.triage.whole.lines, KINDS.triage.whole.chars],
  );
});
