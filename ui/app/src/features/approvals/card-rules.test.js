// Pure tests for the approval card rules (card-rules.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  askAnswers,
  boardAnswerMsg,
  boardAskOptions,
  boardAskTail,
  boardAskSettled,
  boardAskStamp,
  formInitial,
  formMissing,
  formValues,
  isWaitCard,
  miniText,
  optionLabel,
  permissionView,
  shortenPath,
  toggleAskPick,
  togglePick,
} from "./card-rules.js";

/** @typedef {import("../../../../lib/types.js").FormField} FormField */
/** @typedef {import("../../core/state.js").Approval} Approval */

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

void test("shorten: a sibling folder (-, digit, .) stays in full", () => {
  const cmd = "rm -rf /work/app-prod /work/app2 /work/app.bak /work/app_x";
  assert.equal(shortenPath(cmd, "/work/app"), cmd);
});

void test("shorten: the folder as a whole path is cut, bare, quoted or before a file", () => {
  assert.equal(shortenPath("cat /work/app/src/a.js", "/work/app"), "cat src/a.js");
  assert.equal(shortenPath("cd /work/app && ls", "/work/app"), "cd . && ls");
  assert.equal(shortenPath('ls "/work/app"', "/work/app"), 'ls "."');
  assert.equal(shortenPath("/work/app", "/work/app"), ".");
});

void test("shorten: a longer path ending in the folder is not cut (left boundary)", () => {
  const cmd = "ls /data/work/app x/work/app/a.js";
  assert.equal(shortenPath(cmd, "/work/app"), cmd);
});

void test("shorten: a folder with regex characters and a space is matched as text", () => {
  const dir = "/w/a.b+(c) d";
  assert.equal(shortenPath(`ls '${dir}/x' ${dir}`, dir), "ls 'x' .");
  assert.equal(shortenPath("ls /w/aXbc d", dir), "ls /w/aXbc d");
  assert.equal(shortenPath(`ls ${dir}x ${dir}.bak`, dir), `ls ${dir}x ${dir}.bak`);
});

void test("shorten: an astral letter, a combining mark or an emoji after the folder keeps it", () => {
  for (const tail of ["\u{10400}", "́", "\u{1F600}", "\u{1F600}/x"]) {
    const cmd = `rm -rf /work/app${tail}`;
    assert.equal(shortenPath(cmd, "/work/app"), cmd);
  }
});

void test("shorten: an astral letter before the folder keeps it (left boundary)", () => {
  const cmd = "ls \u{10400}/work/app/x \u{1F600}/work/app";
  assert.equal(shortenPath(cmd, "/work/app"), cmd);
});

void test("shorten: = and : are separators; ~ @ \\ + $ before the folder are not", () => {
  const dir = "/work/app";
  assert.equal(shortenPath(`x --out=${dir}/b PATH=${dir}:/bin`, dir), "x --out=b PATH=.:/bin");
  const kept = `ls ~${dir} @${dir}/a \\${dir} +${dir} $${dir}`;
  assert.equal(shortenPath(kept, dir), kept);
});

void test("shorten: the folder / shortens nothing; a trailing / on the folder is ignored", () => {
  assert.equal(shortenPath("rm -rf / /etc", "/"), "rm -rf / /etc");
  assert.equal(shortenPath("cat /work/app/a /work/app", "/work/app/"), "cat a .");
  assert.equal(shortenPath("ls /work/app-prod", "/work/app/"), "ls /work/app-prod");
});

void test("shorten: 200 000 characters of sibling folders stay in full, quickly", () => {
  const cmd = "/work/app-".repeat(20_000);
  const t0 = performance.now();
  assert.equal(shortenPath(cmd, "/work/app"), cmd);
  assert.ok(performance.now() - t0 < 1000);
});

void test("shorten: an empty or missing folder shortens nothing", () => {
  assert.equal(shortenPath("ls /work/app", ""), "ls /work/app");
  assert.equal(shortenPath("ls /work/app", undefined), "ls /work/app");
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

void test("mini: ask shows the first question cut to 60, or 'question'", () => {
  /** @param {object} a */
  const t = (a) =>
    miniText(/** @type {Approval} */ ({ id: 1, key: "k", boot: "", replay: "", at: 0, ...a }));
  assert.equal(
    t({ kind: "ask", questions: [{ question: "q".repeat(80) }] }),
    `❓ ${"q".repeat(60)}`,
  );
  assert.equal(t({ kind: "ask", questions: [] }), "❓ question");
  assert.equal(
    t({ kind: "form", form: { title: "f".repeat(70), fields: [] } }),
    `📋 ${"f".repeat(60)}`,
  );
  assert.equal(t({ kind: "form", form: { fields: [] } }), "📋 form");
  assert.equal(t({ kind: "design", design: { issue: 7, title: "Plan" } }), "📋 #7 · Plan");
  assert.equal(t({ kind: "permission", toolName: "Bash" }), "");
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

// ---------- Board ask cards (#151) ----------
/** @typedef {import("../../../../lib/types.js").Task} Task */
/** @param {Partial<Task>} over @returns {Task} */
const q = (over) => ({
  id: "t1",
  title: "Which way?",
  owner: "user",
  status: "pending",
  kind: "question",
  created: "2026-12-09T00:00:00Z",
  ...over,
});
/** @param {string} id @returns {Task} */
const flow = (id) => ({
  id,
  title: id,
  owner: "agent",
  status: "pending",
  kind: "flow",
  created: "",
});

/** A "board" chat entry for task `taskId` (reducer.js foldAskCard). @param {string} taskId */
const placed = (taskId) => ({ kind: /** @type {const} */ ("board"), text: "?", taskId });

void test("board tail: an open preset question with no chat entry draws; a free question or a todo does not", () => {
  const tasks = [
    q({ id: "a", preset: "branches" }),
    q({ id: "b" }),
    q({ id: "c", kind: undefined, preset: "way" }),
  ];
  assert.deepEqual(
    boardAskTail(tasks, []).map((t) => t.id),
    ["a"],
  );
});

void test("board tail: how-far draws with one open flow issue, not with two", () => {
  const one = [q({ id: "h", preset: "how-far" }), flow("f1")];
  const two = [...one, flow("f2")];
  assert.deepEqual(
    boardAskTail(one, []).map((t) => t.id),
    ["h"],
  );
  assert.deepEqual(boardAskTail(two, []), []);
});

void test("board tail: a question with a chat entry is not at the tail; an answered one with none is not drawn", () => {
  const answered = q({ id: "a", preset: "worktree", status: "done", answer: "yes" });
  const open = q({ id: "o", preset: "worktree" });
  const other = q({ id: "p", preset: "worktree" });
  assert.equal(boardAskSettled(answered), true);
  assert.equal(boardAskSettled(open), false);
  const chat = [{ kind: /** @type {const} */ ("user"), text: "hi" }, placed("o")];
  assert.deepEqual(
    boardAskTail([answered, open, other], chat).map((t) => t.id),
    ["p"],
  );
});

void test("board tail: a card this page drew at the tail stays there once answered", () => {
  const answered = q({ id: "a", preset: "worktree", status: "done", answer: "yes" });
  assert.deepEqual(
    boardAskTail([answered], [], ["a"]).map((t) => t.id),
    ["a"],
  );
  assert.deepEqual(boardAskTail([answered], [placed("a")], ["a"]), []);
});

void test("board card: a click sends the label with no typed; own words send typed: true", () => {
  assert.deepEqual(boardAnswerMsg("t1", { label: "Main only" }), {
    type: "task_update",
    op: "update",
    id: "t1",
    answer: "Main only",
  });
  assert.deepEqual(boardAnswerMsg("t1", { own: "  a branch per issue " }), {
    type: "task_update",
    op: "update",
    id: "t1",
    answer: "a branch per issue",
    typed: true,
  });
  // Own words equal to a label are still typed: the server keeps them, it does not record them.
  assert.equal(boardAnswerMsg("t1", { own: "Main only" })?.typed, true);
  assert.equal(boardAnswerMsg("t1", { label: "Main only", own: "mine" })?.answer, "mine");
  assert.equal(boardAnswerMsg("t1", { own: "   " }), null);
});

void test("board card: a refresh after typed words changes the stamp (card enabled again)", () => {
  const before = q({ id: "r", preset: "develop", options: ["main"] });
  const kept = { ...before, ownWords: "develop then staging" };
  const reasked = { ...kept, options: ["develop:staging", "main"] };
  assert.notEqual(boardAskStamp(kept), boardAskStamp(before), "ownWords set");
  assert.notEqual(boardAskStamp(reasked), boardAskStamp(kept), "new options");
  assert.notEqual(boardAskStamp({ ...before, status: "in_progress" }), boardAskStamp(before));
  assert.equal(boardAskSettled(reasked), false);
});

void test("board card: an answered task keeps its stamp and stays settled", () => {
  const answered = q({
    id: "s",
    preset: "worktree",
    options: ["yes"],
    status: "done",
    answer: "yes",
  });
  assert.equal(
    boardAskStamp({ ...answered }),
    boardAskStamp(answered),
    "same snapshot → same stamp",
  );
  assert.equal(boardAskSettled(answered), true);
});

void test("board card: options keep their meaning; a plain string has none", () => {
  const t = q({ options: ["A", { label: "B", meaning: "means B" }, { label: "C" }] });
  assert.deepEqual(boardAskOptions(t), [
    { label: "A", meaning: "" },
    { label: "B", meaning: "means B" },
    { label: "C", meaning: "" },
  ]);
});

void test("wait card: one page rule (a question marked wait); no preset, a free question or a todo is none", () => {
  assert.equal(isWaitCard(q({ wait: true, issue: 84 })), true);
  assert.equal(isWaitCard(q({ issue: 84 })), false);
  assert.equal(isWaitCard(q({ kind: undefined, wait: true })), false);
});

void test("board tail: an open wait card draws (live, and again after a reload) though it has no preset; answered, it is gone", () => {
  const wait = q({ id: "w", wait: true, issue: 84, options: ["build", "design"] });
  const tasks = [flow("f1"), flow("f2"), q({ id: "b", issue: 84 }), wait];
  assert.deepEqual(
    boardAskTail(tasks, []).map((t) => t.id),
    ["w"],
  );
  const typed = { ...wait, ownWords: "not sure yet" };
  assert.deepEqual(
    boardAskTail([typed], []).map((t) => t.id),
    ["w"],
  );
  const answered = { ...wait, status: /** @type {const} */ ("done"), answer: "build" };
  assert.deepEqual(boardAskTail([answered], []), []);
});
