// issuekit finding add | list | done (#199). A fake gh answers every call (the body views come
// from a queue); no test reaches gh or the network. Records live in a temp repo folder.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  cmdFinding,
  FINDINGS_START,
  FINDINGS_END,
  FINDING_SENTENCE_MAX,
} from "./issuekit-finding.js";

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */

/** A fake gh: each `issue view` answers the next body of `bodies` (the last one repeats); an
 * `issue edit` is recorded with its stdin. @param {string[]} bodies */
function fakeGh(bodies) {
  /** @type {string[]} */
  const edits = [];
  let i = 0;
  /** @param {string[]} args @param {{ input?: string }} [opts] @returns {RunResult} */
  const gh = (args, opts) => {
    if (args[1] === "view") {
      const body = bodies[Math.min(i++, bodies.length - 1)] ?? "";
      return { status: 0, out: JSON.stringify({ body }), err: "" };
    }
    if (args[1] === "edit") edits.push(opts?.input ?? "");
    return { status: 0, out: "", err: "" };
  };
  return { gh, edits };
}

const repoDir = mkdtempSync(path.join(tmpdir(), "issuekit-finding-"));
after(() => {
  rmSync(repoDir, { recursive: true, force: true });
});
const findings = path.join(repoDir, "docs", "library", "findings");
mkdirSync(findings, { recursive: true });
/** @param {string} slug @param {string} extra */
const record = (slug, extra) => {
  writeFileSync(
    path.join(findings, `${slug}.md`),
    `---\ntitle: ${slug}\ndescription: a fix\n${extra}---\n\nbody\n`,
  );
};
record("held", "x-xenomoon-held-by: 'check: check:library'\n");
record("loose", "");

/** @param {string[]} pos @param {Record<string, string>} flags @param {ReturnType<typeof fakeGh>} fake */
function run(pos, flags, fake) {
  /** @type {string[]} */
  const lines = [];
  try {
    cmdFinding(
      pos,
      { repo: "octo/app", ...flags },
      {
        gh: fake.gh,
        cwd: repoDir,
        repoDir,
        log: (l) => lines.push(l),
      },
    );
  } catch (e) {
    return { lines, error: /** @type {Error} */ (e).message };
  }
  return { lines, error: null };
}

const BODY = `Intro text.\n\n${FINDINGS_START}\n- A1 · later · old one.\n${FINDINGS_END}\n\nOutro text.\n`;
const ADD = { id: "B2", verdict: "fix-now", line: "The hook misses a case; add a check." };

test("add: one line between the markers; the text outside them is unchanged", () => {
  const fake = fakeGh([BODY]);
  const r = run(["add", "7"], ADD, fake);
  assert.equal(r.error, null);
  assert.equal(
    fake.edits[0],
    `Intro text.\n\n${FINDINGS_START}\n- A1 · later · old one.\n- B2 · fix-now · The hook misses a case; add a check.\n${FINDINGS_END}\n\nOutro text.\n`,
  );
});

test("add: a body without markers gets the marker pair at its end", () => {
  const fake = fakeGh(["Just text."]);
  assert.equal(run(["add", "7"], ADD, fake).error, null);
  assert.equal(
    fake.edits[0],
    `Just text.\n\n${FINDINGS_START}\n- B2 · fix-now · The hook misses a case; add a check.\n${FINDINGS_END}\n`,
  );
});

test("add: a known id in any letter case is refused; nothing written", () => {
  const fake = fakeGh([BODY]);
  const r = run(["add", "7"], { ...ADD, id: "a1" }, fake);
  assert.match(r.error ?? "", /id "a1" is already a line of #7/);
  assert.equal(fake.edits.length, 0);
});

test("add: a line break or a sentence over the limit is refused; nothing written", () => {
  const fake = fakeGh([BODY]);
  const broken = run(["add", "7"], { ...ADD, line: "one\ntwo" }, fake);
  assert.match(broken.error ?? "", /line break/);
  const long = run(["add", "7"], { ...ADD, line: "x".repeat(FINDING_SENTENCE_MAX + 1) }, fake);
  assert.match(long.error ?? "", new RegExp(`over the limit of ${FINDING_SENTENCE_MAX}`));
  assert.equal(
    run(["add", "7"], { ...ADD, line: "x".repeat(FINDING_SENTENCE_MAX) }, fake).error,
    null,
  );
  assert.equal(fake.edits.length, 1, "only the sentence at the limit is written");
});

test("add: a body that changed between the read and the write is not written", () => {
  const fake = fakeGh([BODY, `${BODY}edited by someone\n`]);
  const r = run(["add", "7"], ADD, fake);
  assert.match(r.error ?? "", /changed while this ran/);
  assert.equal(fake.edits.length, 0);
});

test("list: prints the lines between the markers", () => {
  const fake = fakeGh([BODY]);
  const r = run(["list", "7"], {}, fake);
  assert.deepEqual(r.lines, ["# 1 open finding(s) on #7", "- A1 · later · old one."]);
});

test("done: removes the line when the record exists and carries held-by; the rest unchanged", () => {
  const fake = fakeGh([BODY]);
  const r = run(["done", "7"], { id: "A1", record: "findings/held" }, fake);
  assert.equal(r.error, null);
  assert.equal(fake.edits[0], `Intro text.\n\n${FINDINGS_START}\n${FINDINGS_END}\n\nOutro text.\n`);
});

test("done: a missing record is refused, naming the file and the records command", () => {
  const fake = fakeGh([BODY]);
  const r = run(["done", "7"], { id: "A1", record: "findings/absent" }, fake);
  assert.match(r.error ?? "", /docs\/library\/findings\/absent\.md does not exist/);
  assert.match(r.error ?? "", /library-records\.js new findings absent .*--held-by/);
  assert.equal(fake.edits.length, 0);
});

test("done: a record without held-by is refused, naming the key and the records command", () => {
  const fake = fakeGh([BODY]);
  const r = run(["done", "7"], { id: "A1", record: "findings/loose" }, fake);
  assert.match(r.error ?? "", /has no valid x-xenomoon-held-by/);
  assert.match(r.error ?? "", /library-records\.js new findings loose .*--held-by/);
  assert.equal(fake.edits.length, 0);
});

test("add: a sentence that holds either marker is refused; nothing written", () => {
  for (const m of [FINDINGS_START, FINDINGS_END]) {
    const fake = fakeGh([BODY]);
    const r = run(["add", "7"], { ...ADD, line: `See ${m} here.` }, fake);
    assert.match(r.error ?? "", /holds the marker/);
    assert.equal(fake.edits.length, 0);
  }
});

test("a marker inside a sentence of prose is not a marker; only a line of its own is", () => {
  const prose = `Docs: write ${FINDINGS_START} and ${FINDINGS_END} lines.\n\n${BODY}`;
  const r = run(["list", "7"], {}, fakeGh([prose]));
  assert.equal(r.error, null);
  assert.deepEqual(r.lines, ["# 1 open finding(s) on #7", "- A1 · later · old one."]);
});

const LINE = "- A1 · later · old one.";
const BROKEN = {
  "a lone start": `x\n${FINDINGS_START}\n${LINE}\n`,
  "a lone end": `x\n${LINE}\n${FINDINGS_END}\n`,
  "a reversed pair": `${FINDINGS_END}\n${LINE}\n${FINDINGS_START}\n`,
  "two pairs": `${FINDINGS_START}\n${LINE}\n${FINDINGS_END}\n${FINDINGS_START}\n${FINDINGS_END}\n`,
};

for (const [name, body] of Object.entries(BROKEN))
  test(`${name}: add, list and done all refuse with what to fix; nothing written`, () => {
    for (const [pos, flags] of /** @type {[string[], Record<string, string>][]} */ ([
      [["add", "7"], ADD],
      [["list", "7"], {}],
      [["done", "7"], { id: "A1", record: "findings/held" }],
    ])) {
      const fake = fakeGh([body]);
      const r = run(pos, flags, fake);
      assert.match(r.error ?? "", /body of #7 has .*exactly one .* line above one .* line/, pos[0]);
      assert.deepEqual(r.lines, [], pos[0]);
      assert.equal(fake.edits.length, 0, pos[0]);
    }
  });

test("done: an unknown id is refused; nothing written", () => {
  const fake = fakeGh([BODY]);
  const r = run(["done", "7"], { id: "Z9", record: "findings/held" }, fake);
  assert.match(r.error ?? "", /id "Z9" is not a line of #7/);
  assert.equal(fake.edits.length, 0);
});
