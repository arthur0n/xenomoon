// The other slices of an issue's epic, as facts for the Codex prompts (#155). Codex attacks one
// issue's Design, code or pull request as if the issue were alone; when the issue is one slice of
// an epic, a gap another slice of the same epic already covers is not this issue's defect. This
// module finds the epic from the epic maps' "Slices" lists (read by epic-tool.js, its own parsing)
// and writes one line per other slice: its number, its title (the text of its line in the map)
// and its state as the board records it ("merged" only from the `landing` the Publish check left).
// No epic → "" so the prompts add nothing.
import { PROJECT_DIR } from "../core/config.js";
import { STEP_IDS, canonicalIssue, fromLegacyTitle } from "../features/tasks/flow-machine.js";
import { flowIssueOf, isOpenFlow } from "../features/tasks/flow-task.js";
import { readTasks } from "../features/tasks/tasks-store.js";
import { readProjectSize } from "../../lib/project-settings.js";
import { readEpicMaps } from "./epic-tool.js";

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("./epic-tool.js").EpicMap} EpicMap */
/** @typedef {"merged" | "planned, not merged" | "unknown"} SliceState */

/** The flow states before Publish (where the merge happens): a slice there is not merged yet. */
const BEFORE_PUBLISH = new Set([
  ...STEP_IDS.slice(0, STEP_IDS.indexOf("publish")),
  "ready-not-committed",
]);
/** Waiting states that keep the step they were entered from in `from`. */
const HOLDS = new Set(["needs-information", "waiting-owner"]);
/** An issue reference in a slice line: `#42` or an issue URL. */
const REF = /#(\d+)\b|\/issues\/(\d+)\b/;
const NO_TITLE = "(no title in the epic map)";

/**
 * One slice line of a map (`- [ ] #42 Login form`, or an issue URL): its issue number and the
 * rest of its text as the title. Null for a line with no issue reference (a PRD path).
 * @param {string} line @returns {{ num: string, title: string } | null}
 */
export function sliceOf(line) {
  const words = line
    .replace(/^[-*]\s*\[[ xX]\]\s*/, "")
    .trim()
    .split(/\s+/);
  const at = words.findIndex((w) => REF.test(w));
  const m = at === -1 ? null : REF.exec(words[at] ?? "");
  const num = canonicalIssue(m?.[1] ?? m?.[2]);
  if (!num) return null;
  const title = words
    .filter((_, i) => i !== at)
    .join(" ")
    .replace(/^[\s\-—–:·|]+|[\s\-—–:·|]+$/g, "");
  return { num, title };
}

/** The epic whose Slices list holds `key`, or null. @param {string} key @param {EpicMap[]} maps
 * @returns {EpicMap | null} */
export function epicOf(key, maps) {
  return maps.find((m) => m.slices.some((l) => sliceOf(l)?.num === key)) ?? null;
}

/**
 * The state of slice `num` as the board records it: "merged" when its flow carries `landing:
 * "merged"` (set by the Publish → Waiting for the proof check, flow-task.landing.js; a Done flow
 * keeps it until the board prunes the done task); "planned, not merged" when its open flow is at
 * a step before Publish (or waits on one); "unknown" otherwise.
 * @param {string} num @param {Task[]} tasks @returns {SliceState}
 */
export function sliceState(num, tasks) {
  const mine = tasks.filter((t) => t.kind === "flow" && flowIssueOf(t) === num);
  const task = mine.find(isOpenFlow) ?? mine.at(-1);
  const state = task && (task.flow ?? fromLegacyTitle(task.title));
  if (!state) return "unknown";
  if (state.landing === "merged") return "merged";
  if (!isOpenFlow(task)) return "unknown";
  const at = HOLDS.has(state.at) ? state.from : state.at;
  return at && BEFORE_PUBLISH.has(at) ? "planned, not merged" : "unknown";
}

/**
 * The neighbours block of `issue`: one line per other slice of its epic, `- #<n> · <title> ·
 * <state>`. "" when the issue is in no epic's Slices list, or its epic has no other slice.
 * @param {string | number | undefined} issue @param {EpicMap[]} maps @param {Task[]} tasks
 * @returns {string}
 */
export function neighboursBlock(issue, maps, tasks) {
  const key = canonicalIssue(issue);
  const epic = key ? epicOf(key, maps) : null;
  if (!key || !epic) return "";
  const seen = new Set([key]);
  const lines = [];
  for (const line of epic.slices) {
    const s = sliceOf(line);
    if (!s || seen.has(s.num)) continue;
    seen.add(s.num);
    lines.push(`- #${s.num} · ${s.title || NO_TITLE} · ${sliceState(s.num, tasks)}`);
  }
  return lines.join("\n");
}

/** What the Codex prompts carry beside the issue: the neighbours block and the project size.
 * @typedef {{ neighbours: string, projectSize: string }} PromptContext */

/**
 * The prompt context of one run. A store that cannot be read gives no block: the epic cannot be
 * told (the GitHub read is time-limited and cached, epic-tool.js readEpicMaps). `deps` replaces
 * the readers (tests).
 * @param {string | number | undefined} issue
 * @param {{ maps?: () => EpicMap[], tasks?: () => Task[], projectDir?: string }} [deps]
 * @returns {PromptContext}
 */
export function promptContext(issue, deps = {}) {
  const { maps = readEpicMaps, tasks = readTasks, projectDir = PROJECT_DIR } = deps;
  let neighbours = "";
  try {
    if (canonicalIssue(issue)) neighbours = neighboursBlock(issue, maps(), tasks());
  } catch {
    neighbours = "";
  }
  return { neighbours, projectSize: readProjectSize(projectDir) };
}
