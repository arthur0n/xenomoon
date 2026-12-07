// Pure tests for the approval card rules (card-rules.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  askAnswers,
  formInitial,
  formMissing,
  formValues,
  optionLabel,
  permissionView,
  toggleAskPick,
  togglePick,
} from "./card-rules.js";

/** @typedef {import("../../../../lib/types.js").FormField} FormField */

void test("form: a default picked twice is one pick (a Set, like form.js), sent once", () => {
  /** @type {FormField[]} */
  const fields = [
    {
      id: "env",
      type: "multiselect",
      label: "Env",
      value: ["prod", "dev", "prod"],
      options: [{ label: "prod" }, { label: "dev" }],
    },
  ];
  const draft = formInitial(fields);
  assert.deepEqual(draft.env, ["prod", "dev"]);
  assert.deepEqual(formValues(fields, draft).env, ["prod", "dev"]);
  const picks = /** @type {string[]} */ (draft.env);
  assert.deepEqual(togglePick(togglePick(picks, "dev", true), "dev", true), ["prod", "dev"]);
});

void test("permission: env prefix stripped, project dir shortened, verb kind", () => {
  const v = permissionView("Bash", { command: "A=1 && B=2 && ls /p/src /p" }, "/p");
  assert.deepEqual(v, { cmd: "ls src .", kind: "bash" });
});

void test("permission: file_path is the line when there is no command", () => {
  assert.equal(permissionView("Edit", { file_path: "/p/a.js" }, "/p").cmd, "a.js");
});

void test("permission: JSON fallback cut at 200; unknown tool is task", () => {
  const v = permissionView("Weird", { description: "x".repeat(300) }, undefined);
  assert.equal(v.cmd.length, 200);
  assert.ok(v.cmd.startsWith('{"description":"xxx'));
  assert.equal(v.kind, "task");
});

void test("ask: option label from string or {label}", () => {
  assert.equal(optionLabel("a"), "a");
  assert.equal(optionLabel({ label: "b", description: "d" }), "b");
});

void test("ask: multiSelect toggles membership, single select replaces", () => {
  const qs = [{ question: "M", multiSelect: true }, { question: "S" }];
  let picks = toggleAskPick([], qs, 0, "a");
  picks = toggleAskPick(picks, qs, 0, "b");
  picks = toggleAskPick(picks, qs, 1, "x");
  picks = toggleAskPick(picks, qs, 1, "y");
  assert.deepEqual(picks, [["a", "b"], ["y"]]);
  assert.deepEqual(toggleAskPick(picks, qs, 0, "a"), [["b"], ["y"]]);
});

void test("ask: own answer wins over picks, picks joined, else empty", () => {
  const qs = [{ question: "A" }, { question: "B" }, { question: "C" }];
  const answers = askAnswers(qs, [["x"], ["y", "z"], []], ["  mine  ", "   "]);
  assert.deepEqual(answers, { A: "mine", B: "y, z", C: "" });
});

/** @type {FormField[]} */
const FIELDS = [
  { id: "n", type: "note", label: "hi", value: "read me" },
  { id: "c", type: "checkbox", value: "true" },
  { id: "s", type: "select", value: "gone", options: [{ label: "a" }] },
  {
    id: "m",
    type: "multiselect",
    value: ["a", "zz", "b"],
    options: [{ label: "a" }, { label: "b" }],
  },
  { id: "num", type: "number", value: 3 },
  { id: "t", type: "text" },
];

void test("form: initial draft per field; a pick not among options is dropped", () => {
  assert.deepEqual(formInitial(FIELDS), {
    c: false,
    s: [],
    m: ["a", "b"],
    num: "3",
    t: "",
  });
});

void test("form: required checkbox false is missing; filled fields are not", () => {
  /** @type {FormField[]} */
  const req = [
    { id: "c", type: "checkbox", required: true },
    { id: "s", type: "select", required: true, options: [{ label: "a" }] },
    { id: "m", type: "multiselect", required: true, options: [{ label: "a" }] },
    { id: "t", type: "text", required: true },
    { id: "opt", type: "text" },
    { id: "n", type: "note", required: true },
  ];
  assert.deepEqual(formMissing(req, { c: false, s: [], m: [], t: "  " }), ["c", "s", "m", "t"]);
  assert.deepEqual(formMissing(req, { c: true, s: ["a"], m: ["a"], t: "x" }), []);
});

void test("form: a number default the number input rejects (0x10) starts empty and is missing", () => {
  /** @type {FormField[]} */
  const f = [{ id: "n", type: "number", required: true, value: "0x10" }];
  const draft = formInitial(f);
  assert.deepEqual(draft, { n: "" });
  assert.deepEqual(formMissing(f, draft), ["n"]);
  assert.deepEqual(formValues(f, draft), { n: "" });
});

void test("form: number defaults kept only as valid floating-point numbers", () => {
  /** @param {unknown} value */
  const init = (value) =>
    formInitial([/** @type {FormField} */ ({ id: "n", type: "number", value })]).n;
  for (const v of ["12", "-0.5", "1e3", ".5", "2E-3"]) assert.equal(init(v), v);
  assert.equal(init(3), "3");
  assert.equal(init(0.5), "0.5");
  for (const v of ["+1", " 1", "1 ", "Infinity", "NaN", "1.", "--1", "", "abc"]) {
    assert.equal(init(v), "", `rejects ${JSON.stringify(v)}`);
  }
  assert.equal(init(Infinity), "");
});

void test("form: values read like the old readers; note absent; empty number stays empty", () => {
  const values = formValues(FIELDS, { c: true, s: ["a"], m: ["b"], num: " 4.5 ", t: " hi " });
  assert.deepEqual(values, { c: true, s: "a", m: ["b"], num: 4.5, t: "hi" });
  assert.equal(formValues(FIELDS, formInitial(FIELDS)).num, 3);
  assert.equal(formValues([{ id: "e", type: "number" }], { e: "  " }).e, "");
});
