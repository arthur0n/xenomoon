// More work (#244): the one rule that counts the places of running issues, read by the question
// "Add more work to the queue?" (moreWorkLine, printed by the board tool) and by the start of the
// tagged issues (flow-objective.js movingRows). Nothing here writes the board: the owner's answer
// goes into the objective's existing tag ({shape, limit, issues}). That a chat was asked today is
// kept only in this process's memory.
import { PROJECT_DIR } from "../../core/config.js";
import { issueArg, resolveIssue } from "../../../lib/issue-ref.js";
import { readBuildOutside } from "../../../lib/project-settings.js";
import {
  findOpenFlow,
  flowIssueOf,
  heldByOther,
  isOpenFlow,
  issueKeyOf,
  stateOf,
} from "./flow-task.js";
import { outsideStop } from "./flow-task.outside.js";
import { callerGoal, liveSession } from "./tasks-store.session.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").ObjectiveTag} ObjectiveTag */

/** The places until the owner picks a number. */
export const DEFAULT_PLACES = 3;

/** The states where an issue only waits: for the proof, another issue or information. */
const WAITS = new Set(["waiting-proof", "waiting-issue", "needs-information"]);

/** The steps an interview with the owner comes at. */
const INTERVIEWS = new Set(["direction", "design"]);

/** Does an issue in `state` take a place? An issue that only waits (WAITS, or Build and Fix when
 * the project is built outside the hub: outsideStop, #241) takes none.
 * @param {FlowState | undefined} state @param {boolean} buildOutside @returns {boolean} */
export const takesPlace = (state, buildOutside) =>
  !!state && !WAITS.has(state.at) && !outsideStop(state.at, buildOutside);

/** The places of a tag: the owner's number, or DEFAULT_PLACES with no tag.
 * @param {ObjectiveTag | undefined} tag @returns {number} */
export const placesOf = (tag) => tag?.limit ?? DEFAULT_PLACES;

/** Is the project built outside the hub? A settings file that cannot be read reads as no.
 * @returns {boolean} */
export function projectBuildOutside() {
  try {
    return readBuildOutside(PROJECT_DIR);
  } catch {
    return false;
  }
}

/** The places the open flow issues of the board take; with `session` (#271), only the issues no
 * other live session holds (heldByOther): another session's issues take none of its places.
 * @param {Task[]} list @param {boolean} buildOutside @param {string} [session] */
export const placesTaken = (list, buildOutside, session) =>
  list.filter(
    (t) =>
      isOpenFlow(t) &&
      takesPlace(stateOf(t), buildOutside) &&
      !(session && heldByOther(list, flowIssueOf(t), session, liveSession)),
  ).length;

/** The open flow task of a tag entry, or undefined when the issue has not started. The exact key
 * first; else a bare number resolves as the tools resolve it (resolveIssue): the one open flow
 * whose repo key has that number (a tag of a multi-repo project keeps bare numbers); an ambiguous
 * number stays unresolved.
 * @param {Task[]} list @param {{ issue: number | string }} entry @returns {Task | undefined} */
export function entryFlow(list, entry) {
  const exact = findOpenFlow(list, issueKeyOf(entry.issue) ?? String(entry.issue));
  if (exact) return exact;
  const found = resolveIssue(entry.issue, { board: list });
  return found.ok ? found.task : undefined;
}

/** Does the tag hold the question back? Serial runs one after the other; a tag that lists an issue
 * not marked and not started has one that can start (flow-objective.js movingRows starts it when
 * a place is free). @param {ObjectiveTag | undefined} tag @param {Task[]} list @returns {boolean} */
const tagHoldsBack = (tag, list) =>
  !!tag && (tag.shape === "serial" || tag.issues.some((i) => !i.mark && !entryFlow(list, i)));

/** A new tag without the issues the caller's open objective's tag marked done or dropped: they
 * stay out of the new list. @param {ObjectiveTag | undefined} tag @param {Task[]} list the board
 * before @param {string} [session] the caller's (callerGoal) @returns {ObjectiveTag | undefined} */
export function keepMarkedOut(tag, list, session) {
  const old = callerGoal(list, session)?.tag;
  if (!tag || !old) return tag;
  const marked = new Set(old.issues.filter((i) => i.mark).map((i) => i.issue));
  return { ...tag, issues: tag.issues.filter((i) => !marked.has(i.issue)) };
}

/** Steps of a bug's issue (#319) before its one short form is answered: the cause search and the form. */
const BUG_BEFORE_FORM = new Set(["triage", "direction"]);

/** Does a bug's issue of this chat still wait for its one short form (#319)? The owner's first
 * form on a bug is goal, done and proof, so the queue question waits until each bug had its form.
 * Another live session's issues do not count (heldByOther).
 * @param {Task[]} list @param {string} [session] @returns {boolean} */
const bugBeforeForm = (list, session) =>
  list.some((t) => {
    const s = stateOf(t);
    // A waiting state keeps the stage it came from: a bug waiting from Triage had no form yet.
    const stage = s?.from ?? s?.at ?? "";
    return (
      isOpenFlow(t) &&
      s?.route === "bug" &&
      BUG_BEFORE_FORM.has(stage) &&
      !(session && heldByOther(list, flowIssueOf(t), session, liveSession))
    );
  });

/** The chats asked, session key → the UTC day (YYYY-MM-DD) they were asked on. Memory only; each
 * mark drops the entries of earlier days.
 * @type {Map<string, string>} */
const asked = new Map();

/** Mark chat `key` asked on `day`, and drop the entries of earlier days.
 * @param {string} key @param {string} day */
function markAsked(key, day) {
  for (const [k, d] of asked) if (d < day) asked.delete(k);
  asked.set(key, day);
}

/** Forget every chat asked (tests). */
export const forgetAsked = () => {
  asked.clear();
};

/** A pick of the form below: so many at once. @param {number} n @param {string} upside @param {string} downside */
const upTo = (n, upside, downside) => ({ label: `Up to ${n} at once`, description: `New issues start while fewer than ${n} run`, upside, downside }); // prettier-ignore

/** The form the line names: the existing question form, one select; another number goes in the
 * form's own text box. */
export const MORE_WORK_FORM = {
  title: "Add more work to the queue?",
  description: "Places are free: more issues can run while you answer",
  fields: [
    {
      id: "more",
      label: "Add more work?",
      type: "select",
      required: true,
      options: [
        { label: "No", description: "Nothing is added", upside: "You keep your attention on what already runs.", downside: "The free places stay empty while you answer." }, // prettier-ignore
        { label: "One after the other", description: "What runs goes on; nothing new starts beside it", upside: "Few questions at a time, and the lowest use of your plan.", downside: "The new issues wait, so the whole list takes longest." }, // prettier-ignore
        upTo(2, "A second issue moves while you answer the first.", "You get questions from two issues in the same period."), // prettier-ignore
        upTo(3, "Several issues move at once and the list ends sooner.", "More questions reach you, and your plan is used faster."), // prettier-ignore
        upTo(5, "The list ends soonest.", "The most questions for you, the fastest plan use and a slower machine."), // prettier-ignore
      ],
    },
  ],
};

/** MORE_WORK_FORM as the line prints it: a tool input, without its outer braces. */
const FORM = JSON.stringify(MORE_WORK_FORM)
  .replace(/"(\w+)":/g, "$1:")
  .slice(1, -1);

/**
 * The one line of the board tool when there is room for more work and an interview comes next,
 * else null. Asked at most once a UTC day per chat (`key`); not while the owner paused the work,
 * when the open objective runs its issues one after the other, while its list still has an issue
 * that can start, while a bug's issue still waits for its one short form (#319), or with no free
 * place. Only the main agent's call reads it (task-tool.js).
 * @param {{ op: string, issue?: string | number, list: Task[], key?: string, now: string, paused: boolean, buildOutside: boolean }} a
 * @returns {string | null} */
export function moreWorkLine({ op, issue, list, key = "", now, paused, buildOutside }) {
  if ((op !== "flow" && op !== "next") || issue === undefined || paused) return null;
  if (!INTERVIEWS.has(stateOf(findOpenFlow(list, String(issue)))?.at ?? "")) return null;
  // The chat's own goal and its own issues (#271): `key` is its session.
  const session = key || undefined;
  const tag = callerGoal(list, session)?.tag;
  if (tagHoldsBack(tag, list) || bugBeforeForm(list, session)) return null;
  const places = placesOf(tag);
  const free = places - placesTaken(list, buildOutside, session);
  const day = now.slice(0, 10);
  if (free <= 0 || asked.get(key) === day) return null;
  markAsked(key, day);
  return (
    `MORE WORK: ${free} of ${places} places are free and an interview comes next. Before it, check the open issues; ` +
    `when one can start, show mcp__ui__form {issue:${issueArg(issue)}, ${FORM}} (another number goes in its text box). ` +
    'No: nothing is added. Else op "objective" with tag {shape:"serial" (one after the other, limit 1) or "parallel", limit:<the number>, ' +
    'issues:[the running issues, then the new ones]}; done or dropped issues stay out; then do what op "next" says. Asked at most once a day in this chat.'
  );
}
