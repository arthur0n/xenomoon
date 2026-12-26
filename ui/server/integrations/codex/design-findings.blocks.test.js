// #214 slice 1: Codex's finding blocks are the count. A TOTAL line that disagrees with the blocks
// (or has a bad shape) only warns while blocks exist; with no block it must be a valid zero. A
// finding-like heading that is no block is an error, never a silently skipped finding.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDesignFindings, readFindingsTotal } from "./design-findings.js";

/** @param {string} sev @param {string} title */
const block = (sev, title) => `## [${sev}] ${title}\n- where: app.js:3\n- what: it breaks.`;
const FOUR = [block("P0", "A"), block("P1", "B"), block("P1", "C"), block("P2", "D")].join("\n\n");

/** @param {unknown} r */
const errorOf = (r) => /** @type {{ error?: string }} */ (r).error ?? "";

test("TOTAL 3 with 4 finding blocks: 4 findings and a warning that names the TOTAL line", () => {
  const text = `${FOUR}\n\nTOTAL: 3 findings (1 P0, 1 P1, 1 P2, 0 P3)\n`;
  const r = parseDesignFindings(text);
  assert.ok("findings" in r, errorOf(r));
  assert.deepEqual(
    r.findings.map((f) => [f.id, f.severity, f.title]),
    [
      ["F1", "P0", "A"],
      ["F2", "P1", "B"],
      ["F3", "P1", "C"],
      ["F4", "P2", "D"],
    ],
  );
  assert.match(r.warning ?? "", /TOTAL: 3 findings \(1 P0, 1 P1, 1 P2, 0 P3\)/);
  assert.match(r.warning ?? "", /4 finding blocks/);
  const t = readFindingsTotal(text);
  assert.ok("total" in t, errorOf(t));
  assert.equal(t.total, 4);
  assert.deepEqual(t.counts, { P0: 1, P1: 2, P2: 1, P3: 0 });
  assert.equal(t.line, "TOTAL: 4 findings (1 P0, 2 P1, 1 P2, 0 P3)");
  assert.equal(t.warning, r.warning);
});

test("a right severity count but a wrong per-severity list also only warns", () => {
  const r = parseDesignFindings(`${block("P1", "A")}\n\nTOTAL: 1 finding (1 P0, 0 P1, 0 P2, 0 P3)`);
  assert.ok("findings" in r, errorOf(r));
  assert.equal(r.findings.length, 1);
  assert.match(r.warning ?? "", /1 P0, 0 P1/);
});

test("a TOTAL line of a bad shape after finding blocks only warns", () => {
  const r = parseDesignFindings(`${block("P1", "A")}\n\nTOTAL: 1 finding, all P1`);
  assert.ok("findings" in r, errorOf(r));
  assert.equal(r.findings.length, 1);
  assert.match(r.warning ?? "", /TOTAL: 1 finding, all P1/);
});

test("a right TOTAL gives no warning key at all", () => {
  const r = parseDesignFindings(`${block("P1", "A")}\n\nTOTAL: 1 finding (0 P0, 1 P1, 0 P2, 0 P3)`);
  assert.ok("findings" in r);
  assert.equal("warning" in r, false);
});

test("a block heading with up to 3 spaces before ## is read; 4 spaces is refused", () => {
  const text = (indent = "") =>
    `${indent}## [P1] Indented\n- what: x\n\nTOTAL: 1 finding (0 P0, 1 P1, 0 P2, 0 P3)`;
  for (const indent of [" ", "  ", "   "]) {
    const r = parseDesignFindings(text(indent));
    assert.ok("findings" in r, `${JSON.stringify(indent)}: ${errorOf(r)}`);
    assert.deepEqual(
      r.findings.map((f) => [f.severity, f.title]),
      [["P1", "Indented"]],
    );
    assert.equal("warning" in r, false);
  }
  assert.match(
    errorOf(parseDesignFindings(text("    "))),
    /expected.*found " {4}## \[P1\] Indented"/,
  );
});

test("a finding-like heading that is no block is refused, also when the TOTAL agrees", () => {
  for (const head of [
    "### [P1] Deep",
    "# [P0] Shallow",
    "##[P1] No space",
    "### **[P1][tech] Bold**",
    "## **[P1] Bold block**",
  ]) {
    // prettier-ignore
    const text = `${block("P2", "A")}\n\n${head}\n- what: x\n\nTOTAL: 1 finding (0 P0, 0 P1, 1 P2, 0 P3)`;
    const r = parseDesignFindings(text);
    assert.equal("findings" in r, false, head);
    assert.match(errorOf(r), /expected.*found/, head);
    assert.ok(errorOf(r).includes(head), head);
  }
});

test("a lone finding-like heading with a positive TOTAL is refused, never a zero-finding pass", () => {
  const r = parseDesignFindings(`### [P1] Hidden\n- what: x\n\nTOTAL: 1 finding (0 P0, 1 P1, 0 P2, 0 P3)`); // prettier-ignore
  assert.equal("findings" in r, false);
});

test("no block: the TOTAL must be a valid zero, else the text is refused", () => {
  for (const text of [
    "TOTAL: bad",
    "TOTAL: review incomplete",
    "Nothing to add.\n\nTOTAL: 2 findings (1 P0, 1 P1, 0 P2, 0 P3)",
    "TOTAL: 0 findings (1 P0, 0 P1, 0 P2, 0 P3)",
  ]) {
    assert.equal("findings" in parseDesignFindings(text), false, text);
    assert.equal("total" in readFindingsTotal(text), false, text);
  }
  assert.deepEqual(parseDesignFindings("TOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)"), {
    findings: [],
  });
});

// #275: the reviewer's own `## ` section (no severity, no kind mark) is skipped, never a finding.
const T2 = "TOTAL: 2 findings (0 P0, 1 P1, 1 P2, 0 P3)";
const TWO = [block("P1", "A"), block("P2", "B")];

test("an extra section before, between or after the findings (before TOTAL) is skipped", () => {
  const extra = "## Attack list\n1. auth\n2. races";
  for (const text of [
    [extra, ...TWO, T2],
    [TWO[0], extra, TWO[1], T2],
    [...TWO, extra, T2],
  ].map((parts) => parts.join("\n\n"))) {
    const r = parseDesignFindings(text);
    assert.ok("findings" in r, errorOf(r));
    assert.deepEqual(
      r.findings.map((f) => [f.id, f.severity, f.title]),
      [
        ["F1", "P1", "A"],
        ["F2", "P2", "B"],
      ],
    );
    assert.equal("warning" in r, false);
    assert.ok(!r.findings.some((f) => f.text.includes("races")), "section text stays out");
  }
});

test("an extra section after TOTAL is read; a finding after TOTAL is refused", () => {
  const r = parseDesignFindings(`${TWO.join("\n\n")}\n\n${T2}\n\n## Checks\n- ran tests\n`);
  assert.ok("findings" in r, errorOf(r));
  assert.equal(r.findings.length, 2);
  for (const tail of [
    "## [P1] x\n- what: y",
    "## Checks\nok\n\n## [P1] x",
    "## Checks\n### [P1] x",
  ]) {
    const bad = parseDesignFindings(`${TWO.join("\n\n")}\n\n${T2}\n\n${tail}`);
    assert.match(errorOf(bad), /TOTAL line to be the last line|no finding after the TOTAL/, tail);
  }
});

test("a broken finding heading is not skipped: `## P1 x` fails; `## Finding 3` fails on the TOTAL", () => {
  const p1 = parseDesignFindings([...TWO, "## P1 x\n- what: y", T2].join("\n\n"));
  assert.match(errorOf(p1), /expected block 3 to start with .*found "## P1 x"/);
  const t3 = "TOTAL: 3 findings (0 P0, 2 P1, 1 P2, 0 P3)";
  const f3 = parseDesignFindings([...TWO, "## Finding 3\n- what: y", t3].join("\n\n"));
  assert.match(errorOf(f3), /expected the TOTAL line to count the 2 finding blocks/);
  assert.equal("total" in readFindingsTotal([...TWO, "## Finding 3", t3].join("\n\n")), false);
});

test("a section whose body declares a severity is refused, before or after TOTAL; prose naming P1 is still skipped", () => {
  const p1 = "## Authorization bypass\nSeverity: P1\n- what: unauthenticated request succeeds";
  const p2 = "## [P2] Cache miss\n- what: stale cache";
  const t1 = "TOTAL: 1 findings (0 P0, 0 P1, 1 P2, 0 P3)";
  const before = parseDesignFindings(`${p1}\n\n${p2}\n\n${t1}`);
  assert.match(errorOf(before), /declares a severity.*"## Authorization bypass"/);
  const after = parseDesignFindings(`${p2}\n\n${t1}\n\n## Extra\n- **Severity:** [P0]`);
  assert.match(errorOf(after), /declares a severity.*"## Extra"/);
  const prose = parseDesignFindings(
    `## Attack list\n1. checked the P1 path: clean\n\n${p2}\n\n${t1}`,
  );
  assert.ok("findings" in prose, errorOf(prose));
  assert.deepEqual(
    prose.findings.map((f) => f.title),
    ["Cache miss"],
  );
});

test("the TOTAL trailer itself stays required: missing, doubled or followed by text is refused", () => {
  assert.equal("findings" in parseDesignFindings(`${FOUR}\n`), false);
  const t = "TOTAL: 4 findings (1 P0, 2 P1, 1 P2, 0 P3)";
  assert.equal("findings" in parseDesignFindings(`${FOUR}\n\n${t}\n${t}`), false);
  assert.equal("findings" in parseDesignFindings(`${FOUR}\n\n${t}\nThanks.`), false);
});
