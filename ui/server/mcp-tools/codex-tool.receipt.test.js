// The audit receipt's headline (its first line after the tree line) (#115): Codex's TOTAL line when it is right, else a warning that
// says why. The review text stays in the receipt either way. The stub, `run` and the rest come
// from design-tool-test-support.js (codexRig).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const TMP = mkdtempSync(path.join(tmpdir(), "xeno-codex-receipt-"));
const STUB = path.join(TMP, "stub-companion.mjs");
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = TMP;
process.env.CODEX_ENABLED = "true";
process.env.CODEX_COMPANION = STUB;
const { makeCodexTool } = await import("./codex-tool.js");
const { PROJECT_DIR } = await import("../core/config.js");
const S = await import("./design-tool-test-support.js");
const { run, makeSend, installRecorder } = S.codexRig({
  tmp: TMP,
  stub: STUB,
  makeCodexTool,
  projectDir: PROJECT_DIR,
});

const GOOD = "TOTAL: 1 findings (0 P0, 1 P1, 0 P2, 0 P3)";
// Long enough that the receipt is the skeleton (over 3000 chars): the TOTAL line is then NOT in
// the body, so a first line equal to it can only be the headline.
const FILLER = "The expiry check reads a stale clock value and never refreshes it. ".repeat(60);
const BLOCK = `## [P1] Cache never expires\n- where: cache.js:10\n- what: ${FILLER}`;

/** The headline: the first line of the review body, which follows the receipt's `tree:` line.
 * @param {string} text @returns {string} */
function headline(text) {
  const lines = text.split("\n");
  assert.match(lines[0] ?? "", /^tree: /, "the receipt opens with the tree line");
  return lines[1] ?? "";
}

/** The receipt for an audit whose review text is `prose`. @param {string} prose */
async function auditReceipt(prose) {
  installRecorder({ status: "completed", threadId: "th_r", rawOutput: prose });
  return run({ kind: "audit" }, makeSend().send);
}

test("audit receipt: a right TOTAL line is the headline, right after the tree line", async () => {
  const text = await auditReceipt(`${BLOCK}\n\n${GOOD}\n`);
  assert.equal(headline(text), GOOD);
  assert.ok(text.includes("Cache never expires"), "the review is still shown");
});

test("audit receipt: a missing TOTAL line warns in the headline and keeps the review", async () => {
  const text = await auditReceipt(`${BLOCK}\n`);
  assert.match(headline(text), /^TOTAL line missing or wrong: /);
  assert.ok(text.includes("Cache never expires"), "the review is still shown");
});

// #214: the blocks are the count; a TOTAL line that disagrees is named as a warning.
test("audit receipt: a count that disagrees with the blocks gives the blocks' line and names the warning", async () => {
  const text = await auditReceipt(`${BLOCK}\n\nTOTAL: 0 findings (0 P0, 0 P1, 0 P2, 0 P3)\n`);
  assert.match(headline(text), /^TOTAL: 1 findings \(0 P0, 1 P1, 0 P2, 0 P3\) \(warning: the TOTAL line "TOTAL: 0 findings/); // prettier-ignore
  assert.ok(text.includes("Cache never expires"), "the review is still shown");
});

test("audit receipt: a loose TOTAL line after a block warns; with no block it is still wrong", async () => {
  const text = await auditReceipt(`${BLOCK}\n\nTOTAL: roughly one finding\n`);
  assert.match(headline(text), /^TOTAL: 1 findings .*\(warning: the TOTAL line "TOTAL: roughly one finding" is not/); // prettier-ignore
  const none = await auditReceipt(`${FILLER}\n\nTOTAL: roughly one finding\n`);
  assert.match(headline(none), /^TOTAL line missing or wrong: /);
});
