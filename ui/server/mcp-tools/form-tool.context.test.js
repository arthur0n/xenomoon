// #230 slice 3: a form reaches the owner only with what it is about (title), why it is asked now
// (description) and what each select option does (its description). The real form tool runs in a
// temp project with no open issue, so the question gate lets it through and only the card check
// decides; a refused form opens nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "xeno-formctx-"));
const { makeFormTool } = await import("./form-tool.js");

const WHY = "The theme is built next and needs its colour.";
const SELECT = {
  id: "colour",
  label: "Colour",
  type: "select",
  options: [
    { label: "Gold", description: "The theme uses the gold palette." },
    { label: "Bronze", description: "The theme uses the bronze palette." },
  ],
};

/** Calls the form tool with `input`; returns the forms it opened and its result.
 * @param {Record<string, unknown>} input */
async function ask(input) {
  /** @type {unknown[]} */
  const opened = [];
  /** @type {import("../../lib/types.js").WaitFor} */
  const waitFor = async (_type, payload) => {
    opened.push(payload);
    return { values: {} };
  };
  const tool = makeFormTool(waitFor, /** @type {any} */ ({ take: () => "main" }), () => {});
  const r = /** @type {{ content: { text: string }[], isError?: boolean }} */ (
    await tool.handler(/** @type {any} */ ({ title: "Pick the colour", ...input }), {})
  );
  return { opened, text: r.content[0]?.text ?? "", isError: r.isError === true };
}

test("a form without a description is refused, names the why, and opens nothing", async () => {
  const r = await ask({ fields: [SELECT] });
  assert.equal(r.isError, true);
  assert.match(r.text, /"why" \(why the owner is asked now\)/);
  assert.match(r.text, /"why" the form's description/);
  assert.deepEqual(r.opened, []);
});

test("a select option without a description is refused, named, and nothing opens", async () => {
  const options = [SELECT.options[0], { label: "Bronze" }];
  const r = await ask({ description: WHY, fields: [{ ...SELECT, options }] });
  assert.equal(r.isError, true);
  assert.match(r.text, /a "meaning" \(what picking it does\) for "Bronze"/);
  assert.doesNotMatch(r.text, /"Gold"/);
  assert.deepEqual(r.opened, []);
});

test("a select with no options, or an empty list, is refused, named, and waitFor is never called", async () => {
  const none = { id: "size", label: "Size", type: "select" };
  for (const field of [none, { ...none, options: [] }]) {
    const r = await ask({ description: WHY, fields: [SELECT, field] });
    assert.equal(r.isError, true);
    assert.match(r.text, /select field "size" has no options; a select needs at least one option/);
    assert.deepEqual(r.opened, []);
  }
});

test("a select option with a blank label is refused, named, and waitFor is never called", async () => {
  for (const label of ["", "   "]) {
    const field = {
      id: "tone",
      label: "Tone",
      type: "select",
      options: [{ label, description: "The theme uses a muted tone." }],
    };
    const r = await ask({ description: WHY, fields: [field] });
    assert.equal(r.isError, true);
    assert.match(r.text, /select field "tone" has an option with a blank label/);
    assert.deepEqual(r.opened, []);
  }
});

test("a complete form opens once; a text field needs no option meaning", async () => {
  const text = { id: "name", label: "Name", type: "text" };
  const r = await ask({ description: WHY, fields: [SELECT, text] });
  assert.equal(r.isError, false);
  assert.equal(r.opened.length, 1);
});
