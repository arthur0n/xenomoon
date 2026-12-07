// wizard-view: the three contexts, the "Next" check, the step-2 lists ticked by recommendation,
// the request body and the outcome of a save.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  nextError,
  PICK_ONE,
  WIZARD_CONTEXTS,
  WIZARD_SAVE_FAILED,
  wizardBody,
  wizardLists,
  wizardSaveOutcome,
} from "./wizard-view.js";

const answer = {
  builtins: ["init", "verify", "ship"],
  workspace: [{ name: "ship", description: "Ship it" }],
  overrides: {},
  contexts: { "new-project": ["init", "ship"] },
};

void test("three contexts from the markup; Next without a pick shows the error", () => {
  assert.deepEqual(
    WIZARD_CONTEXTS.map((c) => c.value),
    ["new-project", "existing-project", "new-to-claude"],
  );
  assert.equal(WIZARD_CONTEXTS[1]?.label, "Joining or continuing an existing project");
  assert.equal(nextError(""), PICK_ONE);
  assert.equal(nextError("new-project"), null);
});

void test("step 2: built-ins drop workspace names, rows ticked when recommended, unknown context ticks none", () => {
  const w = wizardLists(answer, "new-project");
  assert.deepEqual(
    w.builtins.rows.map((r) => r.name),
    ["init", "verify"],
  );
  assert.equal(w.workspace.rows[0]?.descText, "— Ship it");
  assert.deepEqual(w.builtinsDraft, { init: true, verify: false });
  assert.deepEqual(w.workspaceDraft, { ship: true });
  const none = wizardLists(answer, "new-to-claude");
  assert.deepEqual(none.builtinsDraft, { init: false, verify: false });
  assert.equal(wizardLists({ ...answer, workspace: [] }, "x").workspace.empty, true);
});

void test("the body: the context and every row on/off, built-ins then workspace", () => {
  const b = wizardBody("new-project", { init: true, verify: false }, { ship: true });
  assert.deepEqual(b, {
    context: "new-project",
    overrides: { init: "on", verify: "off", ship: "on" },
  });
  assert.deepEqual(Object.keys(b.overrides), ["init", "verify", "ship"]);
});

void test("save outcome: failed request, error answer, close", () => {
  assert.deepEqual(wizardSaveOutcome({ ok: false }), { kind: "error", text: WIZARD_SAVE_FAILED });
  assert.deepEqual(wizardSaveOutcome({ ok: true, data: null }), {
    kind: "error",
    text: WIZARD_SAVE_FAILED,
  });
  assert.deepEqual(wizardSaveOutcome({ ok: true, data: { error: "bad request" } }), {
    kind: "error",
    text: "bad request",
  });
  assert.deepEqual(wizardSaveOutcome({ ok: true, data: { ok: true } }), { kind: "close" });
});
