// Question-task fields shared by the task store and the CLI: the one option clamp, the preset
// fields (`preset`, `repo`, `issue`) a fixed owner question carries, and the lookup of its answer.
// Pure: no disk, no server config, so a CLI (issuekit-record.js) can import it.
import { parseIssueRef } from "./issue-ref.js";

/** @typedef {import("./types.js").Task} Task */
/** @typedef {import("./types.js").QuestionPreset} QuestionPreset */
/** @typedef {import("./types.js").TaskOption} TaskOption */

// how-far, way: the issue questions; develop, branches, worktree, default-stop, go-live: the project
// setup questions (#151), go-live the last of them; base-repo: the base repo of one code repo
// (#236), asked like a setup question but in Build only, never in the setup order; spend: which
// of the project's commands cost money (#259), a chat card like base-repo; remove-issues: the
// owner's one Yes that removes the issues it names from the board (#296). Additive: a stored
// question of any listed kind keeps its preset.
export const PRESETS = /** @type {const} */ ([
  "how-far",
  "way",
  "go-live",
  "develop",
  "branches",
  "worktree",
  "default-stop",
  "base-repo",
  "spend",
  "remove-issues",
]);
/** The removal card (#296): one card, one Yes for every issue it names. */
export const REMOVE_PRESET = "remove-issues";
/** Why a helper's op "restart" (a removed issue started again) is refused: the main session's alone,
 * on the owner's word. The approver, the sub-agent grant hook and the store say the same. */
export const RESTART_SUB_REFUSED =
  "Only the orchestrator starts a removed issue again, on the owner's word. Report back.";
/** The project setup questions, in the order they are asked (#151); go-live is the last. The one
 * list: browser code imports it from here (ui/lib/ways-of-working.js needs node modules). */
export const SETUP_ORDER = /** @type {const} */ ([
  "develop",
  "branches",
  "worktree",
  "default-stop",
  "go-live",
]);
/** The base repo question (#236): treated as a setup question (chat card only, never on the board,
 * no issue of its own), but not in SETUP_ORDER, so onboarding and the setup order never ask it. */
export const BASE_REPO_PRESET = "base-repo";
/** The paid-commands question (#259): a chat card like base-repo, not in SETUP_ORDER. */
export const SPEND_PRESET = "spend";
/** True for a setup question's preset, base-repo and spend included. @param {string | undefined} preset
 * @returns {boolean} */
export const isSetupPreset = (preset) =>
  preset !== undefined &&
  (preset === BASE_REPO_PRESET ||
    preset === SPEND_PRESET ||
    /** @type {readonly string[]} */ (SETUP_ORDER).includes(preset));
export const MAX_OPTIONS = 8;
export const MAX_LABEL = 120;
// A meaning is one or two sentences naming up to two branches (ways-of-working.js meanings()):
// about 100 characters today; 300 leaves room for long branch names, and stays under the
// 500 of a task note so a board row never grows past its note.
export const MAX_MEANING = 300;
/** The longest upside or downside of an option (#350): one short line each on the card. */
export const MAX_TRADE_OFF = 140;

/** What the owner gains and loses by a pick (#350). @typedef {{ upside: string, downside: string }} TradeOff */
/** An option the code writes: every part is required, so the type check names a builder or a copy
 * that forgets one. @typedef {{ label: string, meaning: string } & TradeOff} WrittenOption */

/** The parts of a written option a card stores, without its id or its move.
 * @param {WrittenOption} o @returns {WrittenOption} */
export const cardOption = ({ label, meaning, upside, downside }) => ({ label, meaning, upside, downside }); // prettier-ignore

/** The upside and the downside of a stored or sent option, trimmed; an empty one is left out.
 * @param {{ upside?: unknown, downside?: unknown }} o @returns {Partial<TradeOff>} */
export function tradeOffOf(o) {
  const text = (/** @type {unknown} */ v) => (typeof v === "string" ? v.trim() : "");
  const upside = text(o.upside);
  const downside = text(o.downside);
  return { ...(upside ? { upside } : {}), ...(downside ? { downside } : {}) };
}

const REPO = /^[\w.-]+\/[\w.-]+$/;

/** Clamp a question's options: at most 8, labels ≤ 120, meanings ≤ 300. A string stays a string;
 * an object keeps `{ label, meaning?, upside?, downside? }` (the last two never cut, tradeOffOf) and
 * is dropped when its label is not a non-empty string.
 * @param {unknown} options @returns {TaskOption[] | undefined} undefined when none remain */
export function clampOptions(options) {
  if (!Array.isArray(options)) return undefined;
  /** @type {TaskOption[]} */
  const out = [];
  for (const o of /** @type {unknown[]} */ (options)) {
    if (o === null || typeof o !== "object") {
      out.push(String(o).slice(0, MAX_LABEL));
      continue;
    }
    /** @type {{ label?: unknown, meaning?: unknown, upside?: unknown, downside?: unknown }} */
    const obj = o;
    const l = typeof obj.label === "string" ? obj.label.slice(0, MAX_LABEL) : "";
    if (!l) continue;
    const m = typeof obj.meaning === "string" ? obj.meaning.slice(0, MAX_MEANING) : "";
    out.push({ label: l, ...(m ? { meaning: m } : {}), ...tradeOffOf(obj) });
  }
  return out.length ? out.slice(0, MAX_OPTIONS) : undefined;
}

/** The text of an option: the string itself, or an object option's label.
 * @param {TaskOption} opt @returns {string} */
export const optionLabel = (opt) => (typeof opt === "string" ? opt : opt.label);

/** The preset fields a question task carries (#259: a spend card's project folder and commands).
 * @typedef {{ preset?: QuestionPreset, repo?: string, issue?: number | string, project?: string, commands?: string[] }} PresetFields */

/** The issue a card stores (#265): a repo key as its text (`"x#12"`, ui/lib/issue-ref.js), any
 * other value (`12`, `"12"`, `"#12"`) as a positive whole number (`12`, as old boards hold it);
 * undefined for anything else.
 * @param {unknown} raw @returns {number | string | undefined} */
export function cardIssue(raw) {
  const ref = typeof raw === "string" ? parseIssueRef(raw) : null;
  if (ref?.repo) return ref.key;
  // "#12" reads as 12 (#305: the tasks tool takes an issue as 84, "84" or "#84").
  const n = Number(ref ? ref.number : raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

/** The valid preset fields of `spec`; an unknown preset, a repo not `owner/name`, an issue that is
 * neither a positive integer nor a repo key (cardIssue), a project that is no non-empty string, or
 * commands that are not all strings is left out.
 * @param {{ preset?: unknown, repo?: unknown, issue?: unknown, project?: unknown, commands?: unknown } | undefined} spec
 * @returns {PresetFields} */
export function presetFields(spec) {
  const preset = PRESETS.find((p) => p === spec?.preset);
  const repo = typeof spec?.repo === "string" && REPO.test(spec.repo) ? spec.repo : undefined;
  const issue = cardIssue(spec?.issue);
  return {
    ...(preset ? { preset } : {}),
    ...(repo ? { repo } : {}),
    ...(issue !== undefined ? { issue } : {}),
    ...spendFields(spec),
  };
}

/** A spend card's valid fields of `spec` (#259): a non-empty project folder, commands all strings.
 * @param {{ project?: unknown, commands?: unknown } | undefined} spec
 * @returns {{ project?: string, commands?: string[] }} */
function spendFields(spec) {
  const project = typeof spec?.project === "string" && spec.project ? spec.project : undefined;
  const list = spec?.commands;
  const ok = Array.isArray(list) && list.every((c) => typeof c === "string");
  return {
    ...(project ? { project } : {}),
    ...(ok ? { commands: /** @type {string[]} */ ([...list]) } : {}),
  };
}

/** Do two tasks' preset fields match (repo compared case-insensitively, as GitHub does; a spend
 * card's project and commands exactly)?
 * @param {PresetFields} a @param {PresetFields} b @returns {boolean} */
export const samePreset = (a, b) =>
  a.preset === b.preset &&
  (a.repo ?? "").toLowerCase() === (b.repo ?? "").toLowerCase() &&
  a.issue === b.issue &&
  (a.project ?? "") === (b.project ?? "") &&
  JSON.stringify(a.commands ?? null) === JSON.stringify(b.commands ?? null);

/** The answer of the newest answered question task with this preset, repo and issue, or null.
 * Newest = latest `created`; on a tie, the later one in the list. Null also when `want` lacks a
 * valid preset, repo or issue.
 * @param {Task[]} tasks @param {{ preset: QuestionPreset, repo: string, issue: number | string }} want
 * @returns {string | null} */
export function answeredPreset(tasks, want) {
  const key = presetFields(want);
  if (!key.preset || !key.repo || !key.issue) return null;
  /** @type {Task | undefined} */
  let best;
  for (const t of tasks) {
    if (t.kind !== "question" || t.answer == null || !t.preset || !samePreset(t, key)) continue;
    if (!best || String(t.created) >= String(best.created)) best = t;
  }
  return best ? /** @type {string} */ (best.answer) : null;
}
