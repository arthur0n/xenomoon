// node:test coverage for parseDesignFindings: pure text in, findings or an error out.
// A refusal always carries an `error` string and never a `findings` key, so zero findings
// (`{ findings: [] }`) can never be mistaken for a broken result.
import { test } from "node:test";
import assert from "node:assert/strict";
import { findingKind, parseDesignFindings, readFindingsTotal } from "./design-findings.js";

const BLOCK_P0 = `## [P0] Approval is stored before the owner answers
- where: ui/server/features/tasks/design-record.js:40-52
- what: The record is written before the ask resolves.
- why: A cancelled ask leaves an approved Design on disk.
- fix: Write the record after the answer.`;

const BLOCK_P2 = `## [P2] Slice numbers are not checked
- where: design: "slices are numbered 1..k"
- what: Nothing rejects a gap in the numbering.
- why: A slice 3 after slice 1 is accepted.
- fix: Validate the sequence.`;

const TWO = `Checked every claim in the design.

${BLOCK_P0}

${BLOCK_P2}

TOTAL: 2 findings (1 P0, 0 P1, 1 P2, 0 P3)
`;

const ZERO = `Nothing found: I checked every claim the design makes.

TOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)
`;

/** @param {unknown} r @param {RegExp} expected */
function assertRefusal(r, expected) {
  assert.equal("warning" in /** @type {object} */ (r), false);
  assert.ok(r && typeof r === "object");
  assert.equal(typeof (/** @type {{error?: unknown}} */ (r).error), "string");
  assert.equal("findings" in r, false);
  assert.match(String(/** @type {{error: string}} */ (r).error), /expected/);
  assert.match(String(/** @type {{error: string}} */ (r).error), /found/);
  assert.match(String(/** @type {{error: string}} */ (r).error), expected);
}

/** Read with a warning (#214: the blocks are the count): `n` findings and the warning matching.
 * @param {unknown} r @param {number} n @param {RegExp} expected */
function assertWarned(r, n, expected) {
  const o = /** @type {{ findings?: unknown[], warning?: string, error?: string }} */ (r);
  assert.ok(o.findings, o.error);
  assert.equal(o.findings.length, n);
  assert.match(o.warning ?? "", expected);
}

test("a valid text returns F1, F2 in order with severity, title and the whole block as text", () => {
  assert.deepEqual(parseDesignFindings(TWO), {
    findings: [
      {
        id: "F1",
        severity: "P0",
        kind: "tech",
        title: "Approval is stored before the owner answers",
        text: BLOCK_P0,
      },
      {
        id: "F2",
        severity: "P2",
        kind: "tech",
        title: "Slice numbers are not checked",
        text: BLOCK_P2,
      },
    ],
  });
});

test("CRLF line endings are accepted and the text comes back with LF", () => {
  const r = parseDesignFindings(TWO.replace(/\n/g, "\r\n"));
  assert.deepEqual(r, parseDesignFindings(TWO));
  assert.ok("findings" in r);
  assert.equal(r.findings.length, 2);
  assert.equal(r.findings[0]?.text.includes("\r"), false);
});

test("text before the first block is ignored", () => {
  const r = parseDesignFindings(TWO);
  assert.ok("findings" in r);
  assert.equal(r.findings[0]?.text.startsWith("## [P0]"), true);
  assert.equal(JSON.stringify(r).includes("Checked every claim"), false);
});

test("one finding is accepted with `1 finding` in the singular", () => {
  const r = parseDesignFindings(`${BLOCK_P2}\n\nTOTAL: 1 finding (0 P0, 0 P1, 1 P2, 0 P3)`);
  assert.deepEqual(r, {
    findings: [
      {
        id: "F1",
        severity: "P2",
        kind: "tech",
        title: "Slice numbers are not checked",
        text: BLOCK_P2,
      },
    ],
  });
});

test("zero findings: a TOTAL of 0 and no block gives an empty list, not an error", () => {
  const r = parseDesignFindings(ZERO);
  assert.deepEqual(r, { findings: [] });
  assert.equal("error" in r, false);
});

test("zero findings is told apart from every refusal: only refusals lack a findings key", () => {
  const refusals = [
    "",
    "   \n",
    "Looks fine.",
    `${ZERO}\n${ZERO}`,
    "TOTAL: lots",
    "Looks fine.\n\nTOTAL: 1 finding (1 P0, 0 P1, 0 P2, 0 P3)",
    "## Not a severity\n- what: x\n\nTOTAL: 1 finding (1 P0, 0 P1, 0 P2, 0 P3)",
    "### [P0] Not a block\n- what: x\n\nTOTAL: 1 finding (1 P0, 0 P1, 0 P2, 0 P3)",
  ];
  for (const text of refusals) {
    const r = parseDesignFindings(text);
    assert.equal("findings" in r, false, JSON.stringify(text));
    assert.equal(
      typeof (/** @type {{error?: unknown}} */ (r).error),
      "string",
      JSON.stringify(text),
    );
  }
});

test("empty text is refused", () => {
  assertRefusal(parseDesignFindings(""), /empty/);
  assertRefusal(parseDesignFindings("  \n\t\n"), /empty/);
});

test("no TOTAL line is refused with the count found", () => {
  assertRefusal(parseDesignFindings(`${BLOCK_P0}\n`), /TOTAL.*found 0/);
});

test("two TOTAL lines are refused", () => {
  assertRefusal(parseDesignFindings(`${ZERO}\n${ZERO}`), /exactly one.*found 2/);
});

test("a malformed TOTAL line is quoted back: a warning after blocks, a refusal with none", () => {
  assertWarned(
    parseDesignFindings(`${BLOCK_P0}\n\nTOTAL: 1 findings (1 P0, 0 P1, 0 P2)`),
    1,
    /"TOTAL: 1 findings \(1 P0, 0 P1, 0 P2\)"/,
  );
  assertRefusal(
    parseDesignFindings("Fine.\n\nTOTAL: 0 findings (0 P0, 0 P1, 0 P2)"),
    /found "TOTAL: 0 findings \(0 P0, 0 P1, 0 P2\)"/,
  );
});

test("a block count that differs from the TOTAL warns with both numbers; the blocks count", () => {
  assertWarned(
    parseDesignFindings(`${BLOCK_P0}\n\nTOTAL: 2 findings (1 P0, 0 P1, 1 P2, 0 P3)`),
    1,
    /TOTAL: 2 findings.*the 1 finding blocks/,
  );
});

test("per-severity counts that differ from the TOTAL warn with both lists", () => {
  assertWarned(
    parseDesignFindings(`${BLOCK_P0}\n\nTOTAL: 1 finding (0 P0, 1 P1, 0 P2, 0 P3)`),
    1,
    /0 P0, 1 P1, 0 P2, 0 P3.*1 P0, 0 P1, 0 P2, 0 P3/,
  );
});

test("a block with no severity is refused", () => {
  assertRefusal(
    parseDesignFindings(
      "## Missing severity\n- what: x\n\nTOTAL: 1 finding (1 P0, 0 P1, 0 P2, 0 P3)",
    ),
    /expected 1 finding blocks \(TOTAL line\); found 0/,
  );
});

test("a [P4] block is refused", () => {
  assertRefusal(
    parseDesignFindings("## [P4] Too low\n- what: x\n\nTOTAL: 1 finding (1 P0, 0 P1, 0 P2, 0 P3)"),
    /block 1.*found "## \[P4\] Too low"/,
  );
});

test("a block after the TOTAL line is refused (a P0 is never dropped)", () => {
  const text =
    "TOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)\n\n## [P0] Approval bypass\n- where: design\n- what: w\n- why: y\n- fix: f\n";
  assertRefusal(parseDesignFindings(text), /TOTAL line to be the last line; found text after it/);
});

test("any text after the TOTAL line is refused; blank lines after it are fine", () => {
  assertRefusal(parseDesignFindings(`${ZERO}\nThanks.\n`), /last line; found text after it/);
  assert.deepEqual(parseDesignFindings(`${ZERO}\n\n  \n`), { findings: [] });
});

test("a `## ` line and a TOTAL line inside a fenced block are text of the block", () => {
  for (const fence of ["```", "~~~"]) {
    const block = `${BLOCK_P2}\n${fence}js\n## [P0] not a block\nTOTAL: 9 findings (9 P0, 0 P1, 0 P2, 0 P3)\n${fence}`;
    const r = parseDesignFindings(`${block}\n\nTOTAL: 1 finding (0 P0, 0 P1, 1 P2, 0 P3)\n`);
    assert.deepEqual(
      r,
      {
        findings: [
          {
            id: "F1",
            severity: "P2",
            kind: "tech",
            title: "Slice numbers are not checked",
            text: block,
          },
        ],
      },
      fence,
    );
  }
});

test("an unclosed fence is refused", () => {
  assertRefusal(
    parseDesignFindings(`${BLOCK_P0}\n\`\`\`\ncode\n\nTOTAL: 1 finding (1 P0, 0 P1, 0 P2, 0 P3)\n`),
    /unclosed/,
  );
});

const BLOCK_P1 = `## [P1] Approval bypass
- where: design:1
- what: Approval is omitted.
- why: Build begins without consent.
- fix: Require approval.`;

const TOTAL_P1 = "TOTAL: 1 findings (0 P0, 1 P1, 0 P2, 0 P3)";

/** @param {string} block @param {string} total */
function assertOneP1(block, total = TOTAL_P1) {
  assert.deepEqual(parseDesignFindings(`${block}\n\n${total}\n`), {
    findings: [{ id: "F1", severity: "P1", kind: "tech", title: "Approval bypass", text: block }],
  });
}

test("a shorter fence inside a longer one does not close it: a real block is still counted", () => {
  const nested = "````text\n```\n````";
  const text = `${nested}\n## [P0] Approval bypass\n- where: design:1\n- what: Approval is omitted.\n- why: Build begins without consent.\n- fix: Require approval.\n${nested}\nTOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)`;
  assertWarned(parseDesignFindings(text), 1, /TOTAL: 0 findings.*the 1 finding blocks/);
});

test("a closing fence followed by a tab closes it: a real block after it is still counted", () => {
  const p0 =
    "## [P0] Approval bypass\n- where: design:1\n- what: Approval is omitted.\n- why: Build begins without consent.\n- fix: Require approval.";
  const total = "TOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)";
  // The second fence is one line: read wrongly, it closes the first and hides the block.
  assertRefusal(parseDesignFindings(`\`\`\`\ncode\n\`\`\`\t\n${p0}\n\`\`\`\n${total}`), /unclosed/);
  assertWarned(
    parseDesignFindings(`\`\`\`\ncode\n\`\`\`\t \n${p0}\n\`\`\`\ncode\n\`\`\`\n${total}`),
    1,
    /the 1 finding blocks/,
  );
});

test("a four-backtick fence holding a three-backtick line is closed by four backticks", () => {
  assertOneP1(`${BLOCK_P1}\n\`\`\`\`text\n\`\`\`\n\`\`\`\``);
});

test("a closing fence longer than the opening one closes it", () => {
  assertOneP1(`${BLOCK_P1}\n\`\`\`\n## [P0] not a block\n\`\`\`\`\``);
});

test("a closing fence shorter than the opening one does not close it", () => {
  assertRefusal(
    parseDesignFindings(`${BLOCK_P1}\n\`\`\`\`\ncode\n\`\`\`\n\n${TOTAL_P1}\n`),
    /unclosed/,
  );
});

test("a tilde line does not close a backtick fence, nor a backtick line a tilde fence", () => {
  assertRefusal(parseDesignFindings(`${BLOCK_P1}\n\`\`\`\ncode\n~~~\n\n${TOTAL_P1}\n`), /unclosed/);
  assertRefusal(parseDesignFindings(`${BLOCK_P1}\n~~~\ncode\n\`\`\`\n\n${TOTAL_P1}\n`), /unclosed/);
});

test("a closing fence with an info string after it does not close", () => {
  assertRefusal(
    parseDesignFindings(`${BLOCK_P1}\n\`\`\`\ncode\n\`\`\`js\n\n${TOTAL_P1}\n`),
    /unclosed/,
  );
});

test("a fence indented by three spaces is a fence; by four it is not", () => {
  assertOneP1(`${BLOCK_P1}\n   \`\`\`\n## [P0] not a block\n   \`\`\``);
  assertWarned(
    parseDesignFindings(`${BLOCK_P1}\n    \`\`\`\n## [P0] a block\n    \`\`\`\n\n${TOTAL_P1}\n`),
    2,
    /the 2 finding blocks/,
  );
});

test("a backtick fence whose info string holds a backtick is plain text, not a fence", () => {
  assertWarned(
    parseDesignFindings(`${BLOCK_P1}\n\`\`\`a\`b\n## [P0] a block\n\n${TOTAL_P1}\n`),
    2,
    /the 2 finding blocks/,
  );
});

test("a TOTAL of 0 while blocks exist warns; the block is kept", () => {
  assertWarned(
    parseDesignFindings(`${BLOCK_P0}\n\nTOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)`),
    1,
    /TOTAL: 0 findings.*the 1 finding blocks/,
  );
});

test("readFindingsTotal: a right text gives the line, the total and the per-severity counts", () => {
  assert.deepEqual(readFindingsTotal(TWO), {
    line: "TOTAL: 2 findings (1 P0, 0 P1, 1 P2, 0 P3)",
    total: 2,
    counts: { P0: 1, P1: 0, P2: 1, P3: 0 },
  });
});

test("readFindingsTotal: a count that contradicts the blocks warns; the blocks give the counts", () => {
  const text = `## [P1] A finding\n- what: x\n\nTOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)\n`;
  const r = readFindingsTotal(text);
  assert.ok("total" in r);
  assert.deepEqual([r.line, r.total, r.counts], ["TOTAL: 1 findings (0 P0, 1 P1, 0 P2, 0 P3)", 1, { P0: 0, P1: 1, P2: 0, P3: 0 }]); // prettier-ignore
  assert.match(r.warning ?? "", /finding blocks/);
});

test("readFindingsTotal: a total that matches but a severity that does not warns", () => {
  const text = `## [P1] A finding\n- what: x\n\nTOTAL: 1 findings (1 P0, 0 P1, 0 P2, 0 P3)\n`;
  const r = readFindingsTotal(text);
  assert.ok("total" in r);
  assert.deepEqual(r.counts, { P0: 0, P1: 1, P2: 0, P3: 0 });
  assert.match(r.warning ?? "", /1 P0, 0 P1/);
});

test("readFindingsTotal: a missing TOTAL line is an error", () => {
  assertRefusal(readFindingsTotal(`${BLOCK_P0}\n`), /exactly one line/);
});

test("readFindingsTotal: an empty text is an error", () => {
  assertRefusal(readFindingsTotal("  \n"), /empty result/);
});

/** One finding block under `heading`, with its TOTAL line. @param {string} heading */
const one = (heading) => `${heading}\n- what: x\n\nTOTAL: 1 finding (1 P0, 0 P1, 0 P2, 0 P3)\n`;
/** The kind and title of the one finding under `heading`. @param {string} heading */
function kindTitle(heading) {
  const r = parseDesignFindings(one(heading));
  assert.ok("findings" in r, JSON.stringify(r));
  const f = r.findings[0];
  assert.ok(f);
  return { kind: f.kind, title: f.title };
}

test("a [business] mark gives kind business and a title without the mark", () => {
  assert.deepEqual(kindTitle("## [P0][business] Refunds skip the approval"), {
    kind: "business",
    title: "Refunds skip the approval",
  });
});

test("a [tech] mark gives kind tech and a title without the mark", () => {
  assert.deepEqual(kindTitle("## [P0][tech] The lock is never released"), {
    kind: "tech",
    title: "The lock is never released",
  });
});

test("the mark is read in any case and with whitespace between the brackets", () => {
  assert.deepEqual(kindTitle("## [P0]  [BUSINESS]  Refunds skip the approval"), {
    kind: "business",
    title: "Refunds skip the approval",
  });
  assert.deepEqual(kindTitle("## [P0] [Tech] The lock leaks"), {
    kind: "tech",
    title: "The lock leaks",
  });
});

test("a heading with no mark is tech and keeps its title", () => {
  assert.deepEqual(kindTitle("## [P0] The lock leaks"), { kind: "tech", title: "The lock leaks" });
});

test("any other bracket text is tech and stays in the title", () => {
  assert.deepEqual(kindTitle("## [P0][business-rule] Refunds"), {
    kind: "tech",
    title: "[business-rule] Refunds",
  });
  assert.deepEqual(kindTitle("## [P0] Refunds [business]"), {
    kind: "tech",
    title: "Refunds [business]",
  });
});

test("a mark with no title after it is refused like a missing title", () => {
  assertRefusal(parseDesignFindings(one("## [P0][business]")), /title after \[P0\]/);
});

test("the mark does not change the id, the severity counts or the TOTAL reader", () => {
  const text = `## [P1][business] A\n\n## [P2][tech] B\n\nTOTAL: 2 findings (0 P0, 1 P1, 1 P2, 0 P3)\n`;
  const r = parseDesignFindings(text);
  assert.ok("findings" in r);
  assert.deepEqual(
    r.findings.map((f) => [f.id, f.severity, f.kind]),
    [
      ["F1", "P1", "business"],
      ["F2", "P2", "tech"],
    ],
  );
  assert.deepEqual(readFindingsTotal(text), {
    line: "TOTAL: 2 findings (0 P0, 1 P1, 1 P2, 0 P3)",
    total: 2,
    counts: { P0: 0, P1: 1, P2: 1, P3: 0 },
  });
});

test("findingKind: a finding saved without kind is tech; a set kind is kept", () => {
  assert.equal(findingKind({ id: "F1", severity: "P0", title: "t", text: "t" }), "tech");
  assert.equal(
    findingKind({ id: "F1", severity: "P0", kind: "business", title: "t", text: "t" }),
    "business",
  );
});
