// Pure rules behind the React approval cards (permission, ask, form): plain data in, plain data
// out, no DOM and no React. The
// cards hold their draft in component state and call these.
import { PASS_TOOL, passIssue } from "../../../../lib/permission-buttons.js";
import { boardAskSettled, isWaitCard } from "../../../../lib/board-card.js";
import { issueLabel } from "../../../../lib/issue-ref.js";
import { tradeOffOf } from "../../../../lib/question-preset.js";
import { VERB_KIND, stripEnvPrefix } from "../../core/format.js";
import { shortenPath } from "../../core/paths.js";

/** @typedef {import("../../../../lib/types.js").ToolInput} ToolInput */
/** @typedef {import("../../../../lib/types.js").Question} Question */
/** @typedef {import("../../../../lib/types.js").FormField} FormField */
/** @typedef {string | boolean | string[]} FieldDraft - checkbox: boolean; select/multiselect: picks; else text */
/** @typedef {string | number | boolean | string[]} FieldValue */

/** The command line and verb-pill kind of a permission card.
 * @param {string} toolName @param {ToolInput | undefined} input
 * @param {import("../../core/paths.js").PathFolders} [folders] - the project and install folders
 * @returns {{ cmd: string, kind: string }} */
export function permissionView(toolName, input, folders) {
  const raw = input?.command
    ? stripEnvPrefix(input.command)
    : (input?.file_path ?? JSON.stringify(input ?? {}).slice(0, 200));
  return { cmd: shortenPath(raw, folders), kind: VERB_KIND[toolName] ?? "task" };
}

/** Other on a permission or pass card (#288): the owner's words, always a no; nothing is approved
 * and nothing is remembered. @param {string} words @returns {{ allow: false, values: { words: string } }} */
export const otherReply = (words) => ({ allow: false, values: { words: words.trim() } });

// ---------- Select, then Send (#304): every main-view card; the task board keeps click-send ----------
/** The one send button's text on every main-view card. */
export const SEND_LABEL = "Send";
/** The pick id of Other on every card. */
export const OTHER_PICK = "other";

/** The pick after a click on `choice`: a second click on the picked choice unselects it; refused
 * (the pick stays) when it is a yes (Allow once, Always, Run once, File, a board option) while
 * words are typed, or Other while its box is empty.
 * @param {string | null} pick @param {string} choice
 * @param {{ words?: string, yes?: boolean }} [opts] @returns {string | null} */
export function pickChoice(pick, choice, { words = "", yes = false } = {}) {
  if (choice === pick) return null;
  const said = words.trim() !== "";
  if (yes && said) return pick;
  if (choice === OTHER_PICK && !said) return pick;
  return choice;
}

/** Whether a choice can be picked now (its button is on). @param {string} choice
 * @param {{ words?: string, yes?: boolean }} [opts] */
export const choiceOpen = (choice, opts) => pickChoice("", choice, opts) === choice;

/** The pick after the words box changes on a card where typed words are Other: words select
 * Other; emptied words drop an Other pick; else the pick stays.
 * @param {string | null} pick @param {string} words @returns {string | null} */
export function choiceOnWords(pick, words) {
  if (words.trim()) return OTHER_PICK;
  return pick === OTHER_PICK ? null : pick;
}

/** Whether Send is on: never on a locked card; Other needs words; any other pick sends; no pick
 * sends only where the owner fills answers (`emptyOk`: ask, form, Design and findings forms).
 * @param {{ locked: boolean, pick: string | null, words?: string, emptyOk?: boolean }} s */
export function canSend({ locked, pick, words = "", emptyOk = false }) {
  if (locked) return false;
  if (pick === OTHER_PICK) return words.trim() !== "";
  return pick ? true : emptyOk;
}

/** The text of a pointer mini in the right panel (ask, form and design).
 * A permission mini has none.
 * @param {import("../../core/state.js").Approval} a @returns {string} */
export function miniText(a) {
  if (a.kind === "ask") return `❓ ${a.questions?.[0]?.question?.slice(0, 60) ?? "question"}`;
  if (a.kind === "form") return `📋 ${(a.form?.title ?? "form").slice(0, 60)}`;
  if (a.kind === "design") {
    const d = a.design;
    return `📋 ${(d ? `${issueLabel(d.issue)} · ${d.title}` : "design").slice(0, 60)}`;
  }
  // The owner pass (#173): its mini points at the chat card, which shows the command whole.
  const input = /** @type {Record<string, unknown> | undefined} */ (a.toolInput);
  if (a.kind === "permission" && a.toolName === PASS_TOOL) {
    // #281: a pass with no command only files a framework issue.
    if (typeof input?.command !== "string") return "▶ File an issue?";
    const n = passIssue(input.issue);
    return n ? `▶ Run once? ${issueLabel(n)}` : "▶ Run once?";
  }
  return "";
}

/** An ask option's label, string or `{label}`.
 * @param {NonNullable<Question["options"]>[number]} opt @returns {string} */
export const optionLabel = (opt) => (typeof opt === "string" ? opt : opt.label);

/** One click on an option: multi toggles membership, single replaces the pick.
 * @param {string[]} picks @param {string} label @param {boolean} [multi] @returns {string[]} */
export function togglePick(picks, label, multi) {
  if (!multi) return [label];
  return picks.includes(label) ? picks.filter((p) => p !== label) : [...picks, label];
}

/** The ask card's picks after a click on `label` of question `qi`.
 * @param {string[][]} picks @param {Question[]} questions @param {number} qi @param {string} label
 * @returns {string[][]} */
export const toggleAskPick = (picks, questions, qi, label) =>
  questions.map((q, i) =>
    i === qi ? togglePick(picks[i] ?? [], label, q.multiSelect) : (picks[i] ?? []),
  );

/** The reply `answers`: own answer trimmed, else picks joined, else "".
 * @param {Question[]} questions @param {string[][]} picks @param {string[]} own
 * @returns {Record<string, string>} */
export function askAnswers(questions, picks, own) {
  /** @type {Record<string, string>} */
  const answers = {};
  questions.forEach((q, qi) => {
    const custom = own[qi]?.trim() ?? "";
    answers[q.question] = custom || (picks[qi] ?? []).join(", ") || "";
  });
  return answers;
}

/** HTML "valid floating-point number": what `<input type="number">` keeps as its value. */
const VALID_FLOAT = /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][-+]?\d+)?$/;

/** The starting draft per field id; note fields have none. A number
 * default the number input would reject starts empty, as the browser shows it.
 * @param {FormField[]} fields @returns {Record<string, FieldDraft>} */
export function formInitial(fields) {
  /** @type {Record<string, FieldDraft>} */
  const draft = {};
  for (const f of fields) {
    if (f.type === "note") continue;
    if (f.type === "checkbox") draft[f.id] = f.value === true;
    else if (f.type === "select" || f.type === "multiselect") {
      const initial = Array.isArray(f.value) ? f.value : f.value != null ? [f.value] : [];
      // A Set: a default picked twice is one pick, first order kept.
      const picks = [...new Set(initial.map(String))];
      draft[f.id] = picks.filter((v) => (f.options ?? []).some((o) => o.label === v));
    } else {
      const v = f.value != null ? String(f.value) : "";
      draft[f.id] = f.type === "number" && !VALID_FLOAT.test(v) ? "" : v;
    }
  }
  return draft;
}

/** A field's value as form.js's readers give it.
 * @param {FormField} f @param {FieldDraft | undefined} d @returns {FieldValue} */
function readField(f, d) {
  if (f.type === "checkbox") return d === true;
  if (f.type === "select" || f.type === "multiselect") {
    const picks = Array.isArray(d) ? d : [];
    return f.type === "multiselect" ? [...picks] : (picks[0] ?? "");
  }
  const v = typeof d === "string" ? d.trim() : "";
  return f.type === "number" && v !== "" ? Number(v) : v;
}

/** Ids of required fields with no value.
 * @param {FormField[]} fields @param {Record<string, FieldDraft>} draft @returns {string[]} */
export const formMissing = (fields, draft) =>
  fields
    .filter((f) => {
      if (f.type === "note" || !f.required) return false;
      const v = readField(f, draft[f.id]);
      return v === "" || v === false || (Array.isArray(v) && !v.length);
    })
    .map((f) => f.id);

/** The reply `values`; note fields never appear.
 * @param {FormField[]} fields @param {Record<string, FieldDraft>} draft
 * @returns {Record<string, FieldValue>} */
export function formValues(fields, draft) {
  /** @type {Record<string, FieldValue>} */
  const values = {};
  for (const f of fields) if (f.type !== "note") values[f.id] = readField(f, draft[f.id]);
  return values;
}

/** A form's reply (#288): the values, and the owner's words as `other`, apart from them, when he
 * typed any. Other is sent with no required check: `other` set means Other, and it approves nothing.
 * @param {FormField[]} fields @param {Record<string, FieldDraft>} draft @param {string} own
 * @returns {{ values: Record<string, FieldValue>, other?: string }} */
export function formReply(fields, draft, own) {
  const other = own.trim();
  const values = formValues(fields, draft);
  return other ? { values, other } : { values };
}

// ---------- Board ask cards (#151): a preset question task shown in the chat ----------
/** @typedef {import("../../../../lib/types.js").Task} Task */

// The board card rule is one rule for the page and the server's chat timeline (ui/lib/board-card.js).
// A board card's place in the chat is the "board" entry the server stamps (#176).
export { boardAskSettled, isWaitCard };

/** One option as a card draws it; `upside` and `downside` (#350) are absent on an old card.
 * @typedef {{ label: string, meaning: string, upside?: string, downside?: string }} ShownOption */

/** A task's options as they are drawn (a plain string has no meaning).
 * @param {Task} t @returns {ShownOption[]} */
export const boardAskOptions = (t) =>
  (t.options ?? []).map((o) =>
    typeof o === "string"
      ? { label: o, meaning: "" }
      : { label: o.label, meaning: o.meaning ?? "", ...tradeOffOf(o) },
  );

/** The Other choice of every board question (#288): its label and what it does. */
export const OTHER_LABEL = "Other";
export const OTHER_MEANING = "your words below are the answer";
/** The fixed line on the typed-answer box (#230, #288): on every card typed words are Other. */
export const OTHER_LINE = "Your words are the answer and close the card. Other approves nothing.";

/** What a closed question shows as its answer: the option picked, else "Other: <his words>"
 * (#288), else null. @param {Task} t @returns {string | null} */
export const answerShown = (t) =>
  t.answer ?? (t.other != null ? `${OTHER_LABEL}: ${t.other}` : null);

/** The block a card shows under its why: a Publish review's findings, else a spend card's
 * commands, one per line (#259), else a removal card's full list (#296, never cut); null when there
 * is none. @param {Task} t */
const cardBlock = (t) =>
  t.findings?.length
    ? t.findings
    : t.commands?.length
      ? t.commands.join("\n")
      : (t.removal?.text ?? null);

/** What a closed question shows instead of its answer line: the removal card's outcome in full
 * (#296), else its note. @param {Task} t @returns {string | null} */
const noteOf = (t) => t.removal?.outcome ?? (t.note?.length ? t.note : null);

/** What a board question shows, the one view of the chat card (BoardAskCard.jsx) and the task
 * panel (tasks-view.js rowView, TaskRow.jsx) (#230): what it is about (title), why it is asked now,
 * the findings (a spend card: its commands as a list), the note, each option with what it does,
 * and the fixed line on the typed answer.
 * @param {Task} t
 * @returns {{ title: string, why: string | null, findings: string | null, note: string | null, options: ShownOption[], typedLine: string }} */
export const cardParts = (t) => ({
  title: t.title,
  why: t.why?.trim() ? t.why : null,
  findings: cardBlock(t),
  note: noteOf(t),
  options: boardAskOptions(t),
  typedLine: OTHER_LINE,
});

/** The board's own answer message: the owner's words (trimmed) when given, sent with
 * `typed: true`: Other (#288), which closes the card with his words and approves nothing; else
 * the option label with no `typed`; null when there is neither (nothing is sent).
 * @param {string} taskId @param {{ label?: string, own?: string }} pick
 * @returns {{ type: "task_update", op: "update", id: string, answer: string, typed?: true } | null} */
export function boardAnswerMsg(taskId, pick) {
  const own = pick.own?.trim() ?? "";
  if (own) return { type: "task_update", op: "update", id: taskId, answer: own, typed: true };
  const label = pick.label ?? "";
  return label ? { type: "task_update", op: "update", id: taskId, answer: label } : null;
}

/** What the server can change on an open question task after an answer went out: its status,
 * its options (a re-ask) and its kept own words. A card's pending send holds only while this
 * stays the same, so a refresh of the same task id enables the card again.
 * @param {Task} t @returns {string} */
export const boardAskStamp = (t) =>
  JSON.stringify([t.status, boardAskOptions(t), t.ownWords ?? null]);
