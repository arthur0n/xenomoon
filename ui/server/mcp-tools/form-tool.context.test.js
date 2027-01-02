// #230 slice 3: a form reaches the owner only with what it is about (title), why it is asked now
// (description) and what each option does (its description), with its upside and downside (#350). The real form tool runs in a
// temp project with no open issue, so the question gate lets it through and only the card check
// decides; a refused form opens nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { testTempDir } from "../../lib/test-temp-dir.js";

process.env.GAME_DIR = testTempDir("xeno-formctx-");
const { formResultText, makeFormTool } = await import("./form-tool.js");

const WHY = "The theme is built next and needs its colour.";
const SELECT = {
  id: "colour",
  label: "Colour",
  type: "select",
  options: [
    { label: "Gold", description: "The theme uses the gold palette.", upside: "It is ready now.", downside: "It is hard to read." }, // prettier-ignore
    { label: "Bronze", description: "The theme uses the bronze palette.", upside: "It is easy to read.", downside: "It costs a day of work." }, // prettier-ignore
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
    // Parsed first, as the SDK does: a field the schema does not know is dropped (#350).
    await tool.handler(/** @type {any} */ (z.object(tool.inputSchema).parse({ title: "Pick the colour", ...input })), {}) // prettier-ignore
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
  const options = [SELECT.options[0], { ...SELECT.options[1], description: undefined }];
  for (const type of ["select", "multiselect"]) {
    const r = await ask({ description: WHY, fields: [{ ...SELECT, type, options }] });
    assert.equal(r.isError, true, type);
    assert.match(r.text, /a "meaning" \(what picking it does\) for "Bronze"/);
    assert.doesNotMatch(r.text, /"Gold"/);
    assert.deepEqual(r.opened, []);
  }
});

test("a select with no options, or an empty list, is refused, named, and waitFor is never called", async () => {
  const none = { id: "size", label: "Size", type: "select" };
  for (const field of [none, { ...none, options: [] }, { ...none, type: "multiselect" }]) {
    const r = await ask({ description: WHY, fields: [SELECT, field] });
    assert.equal(r.isError, true);
    assert.match(r.text, /select field "size" has no options; a choice needs at least one option/);
    assert.deepEqual(r.opened, []);
  }
});

test("a select option with a blank label is refused, named, and waitFor is never called", async () => {
  for (const [label, type] of [
    ["", "select"],
    ["   ", "select"],
    [" ", "multiselect"],
  ]) {
    // prettier-ignore
    const field = {
      id: "tone",
      label: "Tone",
      type,
      options: [{ label, description: "The theme uses a muted tone." }],
    };
    const r = await ask({ description: WHY, fields: [field] });
    assert.equal(r.isError, true);
    assert.match(r.text, /select field "tone" has an option with a blank label/);
    assert.deepEqual(r.opened, []);
  }
});

test("#288: an option label that starts with Other is refused on a select and a multiselect; nothing opens", async () => {
  for (const [type, label] of [
    ["select", "Other"],
    ["multiselect", "other (say)"],
  ]) {
    const options = [SELECT.options[0], { label, description: "Something else." }];
    const r = await ask({ description: WHY, fields: [{ ...SELECT, type, options }] });
    assert.equal(r.isError, true, `${type} ${label}`);
    assert.match(r.text, /field "colour" has an option whose label starts with "Other"/);
    assert.deepEqual(r.opened, []);
  }
});

test("#288: the result of an Other answer puts his words first, apart from the values, and says it approves nothing", () => {
  const text = formResultText({ values: { colour: "" }, other: " neither, keep the default " });
  assert.match(
    text,
    /^The owner answered Other: his words are his answer\. Other approves nothing/,
  );
  assert.match(text, /His words: neither, keep the default\n/);
  assert.match(text, /"colour": ""/);
  assert.equal(formResultText({ values: { colour: "Gold" } }), JSON.stringify({ colour: "Gold" }, null, 2)); // prettier-ignore
  assert.equal(formResultText({ cancelled: true }), "User dismissed the form without answering.");
});

test("a complete form opens once; a text field needs no option meaning", async () => {
  const text = { id: "name", label: "Name", type: "text" };
  const r = await ask({ description: WHY, fields: [SELECT, text] });
  assert.equal(r.isError, false);
  assert.equal(r.opened.length, 1);
});

/** The fields of the form the page got. @param {{ opened: unknown[] }} r */
const fieldsOf = (r) =>
  /** @type {{ input: { fields: import("../../lib/types.js").FormField[] } }} */ (r.opened[0]).input.fields; // prettier-ignore

const TICK = { id: "docs", label: "Also change the docs", type: "checkbox", upside: "The docs match the page.", downside: "One more file to read." }; // prettier-ignore

test("#350: a select, a multiselect and a tick box without an upside or a downside are refused by name; nothing opens", async () => {
  for (const part of ["upside", "downside"]) {
    const gone = { [part]: undefined };
    const options = [SELECT.options[0], { ...SELECT.options[1], ...gone }];
    const cases = /** @type {[string, object][]} */ ([
      ["Bronze", { ...SELECT, options }],
      ["Bronze", { ...SELECT, type: "multiselect", options }],
      [TICK.label, { ...TICK, ...gone }],
    ]);
    for (const [name, field] of cases) {
      const r = await ask({ description: WHY, fields: [field] });
      assert.equal(r.isError, true, `${name} ${part}`);
      assert.match(r.text, new RegExp(`^card refused: "${name}" has no "${part}"\\.`));
      assert.deepEqual(r.opened, []);
    }
  }
});

test("#350: the same form with both texts opens and the page gets them", async () => {
  const fields = [SELECT, { ...SELECT, id: "more", type: "multiselect" }, TICK];
  const r = await ask({ description: WHY, fields });
  assert.equal(r.isError, false, r.text);
  assert.deepEqual(fieldsOf(r), fields);
});

const NOTE = { id: "facts", label: "To confirm", type: "note", value: "The theme is dark." };
const CONFIRM = { id: "ok", label: "Is this right?", type: "confirm" };

test("#350: a confirm field after a note opens as a required select with the tool's picks and nothing picked", async () => {
  const r = await ask({ description: WHY, fields: [NOTE, { ...CONFIRM, value: "Right" }] });
  assert.equal(r.isError, false, r.text);
  const [note, field] = fieldsOf(r);
  assert.deepEqual(note, NOTE);
  assert.deepEqual(
    field?.options?.map((o) => o.label),
    ["Right", "Something is wrong", "Not needed"],
  );
  assert.ok(field?.options?.every((o) => o.description));
  assert.deepEqual({ ...field, options: null }, { id: "ok", label: "Is this right?", type: "select", required: true, options: null }); // prettier-ignore
});

test("#350: confirm is refused twice in a form, with no note before it, or with options; its labels on a select exempt nothing", async () => {
  const options = [{ label: "Right", description: "Confirms it." }];
  const cases = /** @type {[RegExp, object[]][]} */ ([
    [/more than one confirm field/, [NOTE, CONFIRM, { ...CONFIRM, id: "ok2" }]],
    [/no note stands before the confirm field "ok"/, [CONFIRM, NOTE]],
    [/confirm field "ok" has options/, [NOTE, { ...CONFIRM, options }]],
    [/"Right" has no "upside" and no "downside"/, [NOTE, { ...CONFIRM, type: "select", options }]],
  ]);
  for (const [part, fields] of cases) {
    const r = await ask({ description: WHY, fields });
    assert.equal(r.isError, true, String(part));
    assert.match(r.text, part);
    assert.deepEqual(r.opened, []);
  }
});
