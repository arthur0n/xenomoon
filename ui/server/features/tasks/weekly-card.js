// The weekly card on the board (#326): the project server takes the hub's card once (takeCard), the
// owner's button is recorded (weeklyAnswer) and the ticked findings are filed one issue each
// (fileCard), each issue number saved in the private filings file before the issue goes on the
// board at Screening; a new try files nothing twice. Pure or injected: weekly-card.run.js wires it.
import { makeTask } from "./flow-task.js";
import { CLOSE_LABEL, NO_FINDINGS_REPO, findingId, findingTitle, tickedOf } from "../../../lib/weekly-card.js"; // prettier-ignore

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/weekly-card.js").WeeklyCard} WeeklyCard */
/** @typedef {import("../../../lib/weekly-card.js").CardFinding} CardFinding */

export const WEEKLY_WHY =
  "The weekly review found new findings. Tick each one to file as an issue; a finding not ticked is not shown again and stays in the private report.";
export const CLOSED_NOTE = "Closed, nothing filed. The findings stay in the private report.";
export const INTERRUPTED_NOTE =
  "Filing was interrupted (the project server stopped). Tick and press the button again: an issue already filed is only put on the board.";

/** Is `t` a weekly card? @param {Task | undefined} t */
export const isWeeklyCard = (t) => t?.kind === "question" && t.weekly !== undefined;

/** The board with the card added, or as it was when that card was taken before (`taken: false`).
 * `fileable` false: its issues would go to a public repo, so the card can only be closed.
 * @param {Task[]} list @param {WeeklyCard} card @param {string} now @param {boolean} [fileable]
 * @returns {{ list: Task[], taken: boolean }} */
export function takeCard(list, card, now, fileable = true) {
  if (list.some((t) => t.weekly?.id === card.id)) return { list, taken: false };
  const n = card.findings.length;
  const title = `Weekly review of ${card.run}: ${n} new ${n === 1 ? "finding" : "findings"}`;
  const task = makeTask(list, { title, owner: "user", status: "pending", kind: "question" }, now);
  /** @type {Task} */
  const added = { ...task, why: WEEKLY_WHY, weekly: { ...card, ...(fileable ? {} : { noFindingsRepo: true }) } }; // prettier-ignore
  return { list: [...list, added], taken: true };
}

/** Why the ticked findings are refused, or "": not the card's findings, or a file answer on a card
 * whose issues would go to a public repo (weekly-card.run.js: only "Close, file nothing" answers it).
 * @param {string[] | null} ticked @param {Set<string>} known @param {import("../../../lib/types.js").WeeklyRecord} week */
function tickRefusal(ticked, known, week) {
  if (!ticked?.every((id) => known.has(id)))
    return "tick findings of the card, then press its button.";
  return ticked.length && week.noFindingsRepo ? NO_FINDINGS_REPO : "";
}

/**
 * The owner's button on a weekly card, or undefined when `op` is not an answer on one. Close:
 * the card is done. File: the card is in progress with the ticked numbers, and `weekly` names it.
 * Only the owner's click answers it.
 * @param {Task[]} list @param {{ op: string, id?: string, answer?: string }} op
 * @param {{ by?: "owner" }} origin
 * @returns {{ list: Task[], error?: string, info?: string, weekly?: string } | undefined} */
export function weeklyAnswer(list, op, origin) {
  const card = list.find((t) => t.id === op.id);
  const week = card?.kind === "question" ? card.weekly : undefined;
  if (op.op !== "update" || op.answer == null || !card || !week) return undefined;
  if (origin.by !== "owner") return { list, error: `${card.id} is the owner's weekly card: only his click answers it.` }; // prettier-ignore
  if (card.status !== "pending") return { list, error: `${card.id} is already answered.` };
  const known = new Set(week.findings.map(findingId));
  /** @param {Task} next */
  const put = (next) => list.map((t) => (t === card ? next : t));
  const close = op.answer === CLOSE_LABEL;
  const ticked = close ? [] : tickedOf(op.answer);
  const refused = tickRefusal(ticked, known, week);
  if (refused || !ticked) return { list, error: `${card.id}: ${refused}` };
  // Every answer first finishes the findings that already have an issue number (#326): on the
  // board at Screening and in the private file; only then the ticked ones are filed, or it closes.
  const numbered = Object.keys(week.filed ?? {}).filter((id) => known.has(id));
  const all = [...numbered, ...ticked.filter((id) => !numbered.includes(id))];
  if (!all.length)
    return { list: put({ ...card, answer: CLOSE_LABEL, status: "done", note: CLOSED_NOTE }), info: CLOSED_NOTE }; // prettier-ignore
  const weekly = { ...week, ticked: all };
  const next = { ...card, answer: op.answer, status: /** @type {const} */ ("in_progress"), weekly, note: "Filing…" }; // prettier-ignore
  return { list: put(next), weekly: card.id };
}

/** The body fields of a finding's issue: its number, the run, the severity and where the private
 * report is; nothing of the finding's text. An old package: its whole name (the title may cut it).
 * @param {WeeklyCard} card @param {CardFinding} f */
export const issueFields = (card, f) => ({
  whatHappened: `${findingTitle(card.run, f)}.${f.kind === "package" ? ` The package is ${f.name}.` : ""} Its text is only in the private report on the owner's Mac: ${card.report}`, // prettier-ignore
});

/**
 * @typedef {{
 *   card: () => Task | undefined,
 *   update: (fn: (t: Task) => Task) => void,
 *   filed: (key: string) => number | undefined,
 *   saveFiled: (key: string, issue: number) => boolean,
 *   fileIssue: (title: string, fields: { whatHappened: string }) => Promise<number>,
 *   onBoard: (issue: number) => boolean,
 *   startFlow: (issue: number) => string | undefined,
 *   elsewhere?: string,
 *   repo?: string,
 * }} FileDeps `startFlow` gives the refusal, or undefined when the issue is on the board.
 * `elsewhere`: the repo the issues go to when it is not the project's issues repo: no flow is
 * started on this board. `repo`: the repo the issues go to, kept on the card (`filedIn`), which
 * shows each issue as `owner/repo#N`. */

/** Why a filing stopped, as the card's note: fixed words, no error text.
 * @param {number} done @param {number} all */
const stoppedNote = (done, all) =>
  `Filing stopped after ${done} of ${all}. Tick and press the button again: an issue already filed is only put on the board.`;

/**
 * The issue of finding `id` (findingId): a number found on the card's record or in the private
 * file is filed already; else it is filed now and its number is written on the card's record at
 * once (F10: a number is not hole text), then in the private file. A number missing from the
 * private file is saved there again; a failed save throws (the card's record keeps the number).
 * @param {FileDeps} deps @param {import("../../../lib/types.js").WeeklyRecord} week @param {string} id
 * @param {Record<string, number>} filedOn the card's numbers so far, changed in place
 * @returns {Promise<number>} */
async function issueOf(deps, week, id, filedOn) {
  const key = `${week.id}#${id}`;
  const f = week.findings.find((x) => findingId(x) === id);
  let issue = deps.filed(key) ?? filedOn[id];
  if (!f) throw new Error("no finding");
  if (issue === undefined) {
    issue = await deps.fileIssue(findingTitle(week.run, f), issueFields(week, f));
    filedOn[id] = issue;
    const on = { ...filedOn };
    deps.update((t) => ({ ...t, weekly: { ...week, ...t.weekly, ...filedInOf(deps), filed: on } })); // prettier-ignore
  }
  filedOn[id] = issue;
  if (deps.filed(key) === undefined && !deps.saveFiled(key, issue)) throw new Error("not saved"); // prettier-ignore
  return issue;
}

/** The board with every weekly card left in progress (the server stopped while filing) waiting
 * again for the button; its numbers stay, so the next click files nothing twice.
 * @param {Task[]} list @returns {Task[] | null} null when there is none */
export function resumeInterrupted(list) {
  if (!list.some((t) => isWeeklyCard(t) && t.status === "in_progress")) return null;
  return list.map((t) =>
    isWeeklyCard(t) && t.status === "in_progress"
      ? { ...t, status: "pending", answer: undefined, note: INTERRUPTED_NOTE }
      : t,
  );
}

/**
 * File the ticked findings of the card: per finding, its issue number saved first (a saved one is
 * never filed again), then the issue on the board at Screening. All done: the card is done. A
 * stop: the card waits again for the button, its note says how far it came.
 * @param {FileDeps} deps @returns {Promise<{ filed: number[], stopped: boolean }>} */
export async function fileCard(deps) {
  const start = deps.card();
  const week = start?.weekly;
  if (!start || !week?.ticked) return { filed: [], stopped: true };
  /** @type {Record<string, number>} */
  const filedOn = { ...week.filed };
  /** @type {number[]} */
  const filed = [];
  const mark = filedInOf(deps);
  for (const id of week.ticked) {
    try {
      const issue = await issueOf(deps, week, id, filedOn);
      // Another repo's issue: no flow on this board (its number would name this repo's issue).
      if (!deps.elsewhere && !deps.onBoard(issue) && deps.startFlow(issue)) throw new Error("not on the board"); // prettier-ignore
      filed.push(issue);
    } catch {
      deps.update((t) => ({ ...t, status: "pending", answer: undefined, note: stoppedNote(filed.length, week.ticked?.length ?? 0), weekly: { ...week, ...mark, filed: filedOn } })); // prettier-ignore
      return { filed, stopped: true };
    }
  }
  const note = doneNote(start.answer === CLOSE_LABEL, filed, deps.elsewhere);
  deps.update((t) => ({
    ...t,
    status: "done",
    note,
    weekly: { ...week, ...mark, filed: filedOn },
  }));
  return { filed, stopped: false };
}

/** The record's `filedIn`: the repo the card's issues go to (a retry into another repo is stopped
 * before anything is filed, weekly-card.run.js). @param {FileDeps} deps */
const filedInOf = (deps) => {
  const repo = deps.repo ?? deps.elsewhere;
  return repo ? { filedIn: repo } : {};
};

/** The done card's note. `elsewhere`: the repo the issues went to, when it is not the project's
 * issues repo (no flow on this board). @param {boolean} closed @param {number[]} filed
 * @param {string} [elsewhere] */
function doneNote(closed, filed, elsewhere) {
  const refs = filed.map((i) => `${elsewhere ?? ""}#${i}`).join(", ");
  const on = elsewhere ? `${refs}; their flow runs in ${elsewhere}, not on this board.` : `${refs}, each on the board at Screening.`; // prettier-ignore
  return closed ? `${CLOSED_NOTE} Issues filed before: ${on}` : `Filed ${on}`;
}
