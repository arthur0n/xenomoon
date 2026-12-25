// The install's seed of the paid-commands answer (#259): a terminal answer marks the policy block
// answered, so a session never asks it again; no terminal answer, no mark.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { seedProjectSettings } from "./prepare-project.js";
import { readSpendAnswer } from "../../lib/spend-answer.js";

const tmp = () => mkdtempSync(path.join(tmpdir(), "seed-spend-"));

test("a terminal answer to the paid-commands question marks the policy block answered; no answer, no mark", () => {
  const answered = tmp();
  seedProjectSettings({ target: answered, hasPolicyBlock: false, spendPatterns: [], spendAnswered: "2026-12-25" }); // prettier-ignore
  assert.deepEqual(readSpendAnswer(answered), { state: "answered", at: "2026-12-25" });
  const silent = tmp();
  seedProjectSettings({ target: silent, hasPolicyBlock: false, spendPatterns: [] });
  assert.deepEqual(readSpendAnswer(silent), { state: "unasked" });
});
