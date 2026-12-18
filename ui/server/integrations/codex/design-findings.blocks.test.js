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

test("the TOTAL trailer itself stays required: missing, doubled or followed by text is refused", () => {
  assert.equal("findings" in parseDesignFindings(`${FOUR}\n`), false);
  const t = "TOTAL: 4 findings (1 P0, 2 P1, 1 P2, 0 P3)";
  assert.equal("findings" in parseDesignFindings(`${FOUR}\n\n${t}\n${t}`), false);
  assert.equal("findings" in parseDesignFindings(`${FOUR}\n\n${t}\nThanks.`), false);
});
