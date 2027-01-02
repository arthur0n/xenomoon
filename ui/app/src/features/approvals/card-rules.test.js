// Pure tests for the approval card rules (card-rules.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  askAnswers,
  boardAnswerMsg,
  boardAskOptions,
  boardAskSettled,
  boardAskStamp,
  cardParts,
  OTHER_LINE,
  answerShown,
  formInitial,
  formMissing,
  formReply,
  formValues,
  isWaitCard,
  miniText,
  optionLabel,
  otherReply,
  permissionView,
  toggleAskPick,
  togglePick,
  SEND_LABEL,
  OTHER_PICK,
  pickChoice,
  choiceOpen,
  choiceOnWords,
  canSend,
} from "./card-rules.js";
import { opensBoardCard } from "../../../../lib/board-card.js";

/** @typedef {import("../../../../lib/types.js").FormField} FormField */
/** @typedef {import("../../core/state.js").Approval} Approval */

void test("#304: the one send button says Send", () => {
  assert.equal(SEND_LABEL, "Send");
});

void test("#304 pickChoice: a click picks; a yes is refused while words are typed; Other waits for words", () => {
  assert.equal(pickChoice(null, "deny"), "deny");
  assert.equal(pickChoice("deny", "once", { yes: true }), "once");
  assert.equal(pickChoice(OTHER_PICK, "once", { words: " push later ", yes: true }), OTHER_PICK);
  assert.equal(pickChoice("no", OTHER_PICK, { words: "  " }), "no");
  assert.equal(pickChoice("no", OTHER_PICK, { words: "x" }), OTHER_PICK);
  assert.equal(pickChoice(OTHER_PICK, "no", { words: "x" }), "no", "a no may go with words");
  assert.equal(choiceOpen("always", { words: "x", yes: true }), false);
  assert.equal(choiceOpen(OTHER_PICK, {}), false);
  assert.equal(choiceOpen("skip", { words: "x" }), true);
});

void test("fix 2: a second click on the picked choice unselects it, Other and a yes included", () => {
  assert.equal(pickChoice("skip", "skip"), null);
  assert.equal(pickChoice(OTHER_PICK, OTHER_PICK, { words: "x" }), null);
  assert.equal(pickChoice("once", "once", { yes: true }), null);
  assert.equal(choiceOpen("skip", {}), true, "an unpicked choice stays open");
});

void test("#304 choiceOnWords: typed words select Other; emptied words drop Other; else the pick stays", () => {
  assert.equal(choiceOnWords(null, " a "), OTHER_PICK);
  assert.equal(choiceOnWords("once", "a"), OTHER_PICK);
  assert.equal(choiceOnWords(OTHER_PICK, "  "), null);
  assert.equal(choiceOnWords("skip", ""), "skip");
  assert.equal(choiceOnWords(null, ""), null);
});

void test("#304 canSend: off when locked; Other needs words; a pick sends; no pick only with emptyOk", () => {
  assert.equal(canSend({ locked: true, pick: "once" }), false);
  assert.equal(canSend({ locked: false, pick: OTHER_PICK, words: " " }), false);
  assert.equal(canSend({ locked: false, pick: OTHER_PICK, words: "x" }), true);
  assert.equal(canSend({ locked: false, pick: "deny" }), true);
  assert.equal(canSend({ locked: false, pick: null }), false);
  assert.equal(canSend({ locked: false, pick: null, emptyOk: true }), true);
  assert.equal(canSend({ locked: true, pick: null, emptyOk: true }), false);
});

void test("formReply (#288): words typed ride as `other`, apart from the values; none without words", () => {
  /** @type {FormField[]} */
  const fields = [{ id: "pick", label: "Pick", type: "multiselect", required: true, options: [{ label: "A" }] }]; // prettier-ignore
  assert.deepEqual(formReply(fields, { pick: [] }, "  my own way  "), { values: { pick: [] }, other: "my own way" }); // prettier-ignore
  assert.deepEqual(formReply(fields, { pick: ["A"] }, "   "), { values: { pick: ["A"] } });
});

void test("otherReply (#288): a permission or pass card's Other is a no with the words, never a yes", () => {
  assert.deepEqual(otherReply(" later "), { allow: false, values: { words: "later" } });
});

void test("cardParts (#230, #288): title, why now, findings, note, options with meanings; one Other line on every card", () => {
  /** @type {import("../../../../lib/types.js").Task} */
  const base = { id: "t1", title: "#84 stopped at Build.", owner: "user", status: "pending", kind: "question", created: "now", options: ["Stop", { label: "Go", meaning: "goes on" }] }; // prettier-ignore
  const wait = { ...base, wait: /** @type {const} */ (true), why: "Slice 2 is red.", findings: "F1", note: "n" }; // prettier-ignore
  assert.deepEqual(cardParts(wait), {
    title: "#84 stopped at Build.",
    why: "Slice 2 is red.",
    findings: "F1",
    note: "n",
    options: [
      { label: "Stop", meaning: "" },
      { label: "Go", meaning: "goes on" },
    ],
    typedLine: OTHER_LINE,
  });
  assert.equal(cardParts({ ...base, preset: "how-far" }).typedLine, OTHER_LINE);
  const free = cardParts({ ...base, why: " ", note: "" });
  assert.deepEqual([free.why, free.findings, free.note, free.typedLine], [null, null, null, OTHER_LINE]); // prettier-ignore
  assert.match(OTHER_LINE, /Your words are the answer.*Other approves nothing/);
  assert.doesNotMatch(OTHER_LINE, /decide nothing|kept for the agents/);
});

void test("answerShown (#288): the option picked, else Other with his words, else nothing", () => {
  /** @type {import("../../../../lib/types.js").Task} */
  const base = { id: "t1", title: "#84 stopped at Build.", owner: "user", status: "done", kind: "question", created: "now" }; // prettier-ignore
  assert.equal(answerShown({ ...base, answer: "Go on at Build" }), "Go on at Build");
  assert.equal(answerShown({ ...base, other: "hold it" }), "Other: hold it");
  assert.equal(answerShown(base), null);
  assert.equal(boardAskSettled({ ...base, other: "hold it" }), true, "Other closes the card");
});

void test("cardParts (#259): a spend card lists its commands, one per line, in the findings block", () => {
  /** @type {import("../../../../lib/types.js").Task} */
  const spend = { id: "t2", title: "Which of these commands cost money?", owner: "user", status: "pending", kind: "question", created: "now", preset: "spend", commands: ["gen-assets", "eval:real"] }; // prettier-ignore
  assert.equal(cardParts(spend).findings, "gen-assets\neval:real");
  assert.equal(cardParts({ ...spend, commands: [] }).findings, null);
});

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
  const v = permissionView("Bash", { command: "A=1 && B=2 && ls /p/src /p" }, { project: "/p" });
  assert.deepEqual(v, { cmd: "ls src .", kind: "bash" });
});

void test("permission: file_path is the line when there is no command", () => {
  assert.equal(permissionView("Edit", { file_path: "/p/a.js" }, { project: "/p" }).cmd, "a.js");
});

void test("permission: a path inside the install folder shows relative to the install", () => {
  const folders = { project: "/p", install: "/opt/xm" };
  assert.equal(
    permissionView("Read", { file_path: "/opt/xm/plugin/docs/x.md" }, folders).cmd,
    "plugin/docs/x.md",
  );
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
    miniText(/** @type {Approval} */ ({ id: 1, key: "k", boot: "", replay: "", ...a }));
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
  // A repo-keyed issue (#265) shows its key through the one label helper.
  assert.equal(t({ kind: "design", design: { issue: "x#12", title: "Plan" } }), "📋 x#12 · Plan"); // prettier-ignore
  assert.equal(t({ kind: "permission", toolName: "Bash" }), "");
  assert.equal(t({ kind: "permission", toolName: "mcp__ui__pass", toolInput: { issue: 42, command: "ls" } }), "▶ Run once? #42"); // prettier-ignore
});

void test("the pass's side card with no project issue shows no number: never #NaN or an empty #", () => {
  const t = (/** @type {Record<string, unknown>} */ toolInput) =>
    miniText(/** @type {any} */ ({ kind: "permission", toolName: "mcp__ui__pass", toolInput }));
  for (const input of [{}, { issue: 0 }, { issue: "x" }, { issue: -3 }])
    assert.equal(t({ ...input, command: "ls" }), "▶ Run once?");
});

void test("the pass's side card with no command asks to file an issue", () => {
  const t = (/** @type {Record<string, unknown>} */ toolInput) =>
    miniText(/** @type {any} */ ({ kind: "permission", toolName: "mcp__ui__pass", toolInput }));
  for (const input of [{}, { issue: 42 }]) assert.equal(t(input), "▶ File an issue?");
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

// The board card rule (ui/lib/board-card.js opensBoardCard) decides which question the server's
// timeline places in the chat (#176); an answered one keeps the place it got (chat-timeline.test.js).
/** @param {readonly Task[]} tasks @returns {string[]} */
const opening = (tasks) => tasks.filter((t) => opensBoardCard(t, tasks)).map((t) => t.id);

void test("board card rule: an open preset question opens a card; a free question or a todo does not", () => {
  const tasks = [
    q({ id: "a", preset: "branches" }),
    q({ id: "b" }),
    q({ id: "c", kind: undefined, preset: "way" }),
  ];
  assert.deepEqual(opening(tasks), ["a"]);
});

void test("board card rule: how-far opens a card with one open flow issue, not with two", () => {
  const one = [q({ id: "h", preset: "how-far" }), flow("f1")];
  const two = [...one, flow("f2")];
  assert.deepEqual(opening(one), ["h"]);
  assert.deepEqual(opening(two), []);
});

void test("board card rule: an answered question opens no card", () => {
  const answered = q({ id: "a", preset: "worktree", status: "done", answer: "yes" });
  const open = q({ id: "o", preset: "worktree" });
  assert.equal(boardAskSettled(answered), true);
  assert.equal(boardAskSettled(open), false);
  assert.deepEqual(opening([answered, open]), ["o"]);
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
  // Own words equal to a label are still typed: Other, the server records no pick (#288).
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

void test("board card: an option keeps its upside and downside; an old one has neither (#350)", () => {
  const both = { label: "A", meaning: "means A", upside: "fast", downside: "costly" };
  const t = q({ options: [both, { label: "B", meaning: "means B" }] });
  assert.deepEqual(boardAskOptions(t), [both, { label: "B", meaning: "means B" }]);
});

void test("wait card: one page rule (a question marked wait); no preset, a free question or a todo is none", () => {
  assert.equal(isWaitCard(q({ wait: true, issue: 84 })), true);
  assert.equal(isWaitCard(q({ issue: 84 })), false);
  assert.equal(isWaitCard(q({ kind: undefined, wait: true })), false);
});

void test("board card rule: an open wait card opens a card though it has no preset; answered, it opens none", () => {
  const wait = q({ id: "w", wait: true, issue: 84, options: ["build", "design"] });
  const tasks = [flow("f1"), flow("f2"), q({ id: "b", issue: 84 }), wait];
  assert.deepEqual(opening(tasks), ["w"]);
  const typed = { ...wait, ownWords: "not sure yet" };
  assert.deepEqual(opening([typed]), ["w"]);
  const answered = { ...wait, status: /** @type {const} */ ("done"), answer: "build" };
  assert.deepEqual(opening([answered]), []);
});
