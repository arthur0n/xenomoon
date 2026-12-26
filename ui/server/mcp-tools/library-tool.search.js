// The `library` tool's `search` action (#76): one query over the project's client part (the
// issue's change folder when it has one), its internal part, the records held on open flows and the
// session's domain library, through the records CLI's own matcher. Reads only; a missing root has no records.
import { issueLabel } from "../../lib/issue-ref.js";
import { RECORD_STATUSES } from "../../lib/records.js";
import { issueChangeDir } from "./library-tool.hold.js";
import { searchRecords } from "../features/library/record-ops.js";
import { clientLibraryRoot, internalLibraryRoot } from "../features/library/project-library.js";
import { isOpenFlow } from "../features/tasks/flow-task.js";

/** The most hit lines one search returns; the rest is counted as "N more". */
export const SEARCH_CAP = 20;

/**
 * The libraries a search reads, by name, in the order hits are listed.
 * @param {string | null} changeDir  the issue's change folder, if any
 * @param {{ projectDir: string, changeDirFor: (issue: string | number) => string | null, domainLibraryDir?: string }} deps
 * @returns {[string, string][]}
 */
function searchRoots(changeDir, deps) {
  /** @type {[string, string][]} */
  const roots = [
    ["client", clientLibraryRoot(changeDir ?? deps.projectDir)],
    ["internal", internalLibraryRoot(deps.projectDir)],
  ];
  if (deps.domainLibraryDir) roots.push(["domain", deps.domainLibraryDir]);
  return roots;
}

/** A held record's status as a search shows it: draft when none was given (createRecord's default). */
const heldStatus = (/** @type {{ status?: string }} */ h) => h.status ?? "draft";

/**
 * The hit lines of the records held on open flows (`[held on #N]`), filtered as searchRecords
 * filters a root. @param {import("../../lib/types.js").Task[]} tasks
 * @param {{ text: string, kind?: string, status?: string }} filter @returns {string[]}
 */
function heldLines(tasks, filter) {
  const needle = filter.text.toLowerCase();
  return tasks.filter(isOpenFlow).flatMap(
    (t) =>
    (t.flow?.held ?? [])
      .filter((h) => (!filter.kind || h.kind === filter.kind) && (!filter.status || heldStatus(h) === filter.status)) // prettier-ignore
      .filter((h) => [h.slug, h.title ?? "", h.description, ...(h.tags ?? [])].join(" ").toLowerCase().includes(needle)) // prettier-ignore
      .map((h) => `[held on ${issueLabel(String(t.flow?.issue))}] ${h.kind}/${h.slug} (${heldStatus(h)}) ${h.title ?? h.slug} — ${h.description}`), // prettier-ignore
  );
}

/**
 * The result text of a search, or a refusal text starting with `refused:`.
 * @param {{ query?: string, kind?: string, status?: string, issue?: number | string }} input
 * @param {Parameters<typeof searchRoots>[1] & { readTasks?: () => import("../../lib/types.js").Task[] }} deps
 * @returns {{ text: string, refused?: true }}
 */
export function searchLibraries(input, deps) {
  const query = input.query?.trim();
  if (!query) return { text: "`search` needs `query`: a word or phrase to find", refused: true };
  if (input.status !== undefined && !RECORD_STATUSES.some((s) => s === input.status))
    return { text: `\`status\` must be one of ${RECORD_STATUSES.join(", ")}`, refused: true };
  const filter = { text: query, kind: input.kind, status: input.status };
  const at = issueChangeDir(input.issue, deps);
  if ("refused" in at) return { text: at.refused, refused: true };
  const lines = searchRoots(at.changeDir, deps).flatMap(([name, root]) => [
    ...searchRecords(root, filter).map(
      ({ kind, record: r }) =>
        `[${name}] ${kind}/${r.slug} (${r.status}) ${r.title} — ${r.description}`,
    ),
    // Held records are client records not yet in any folder: listed after the internal part.
    ...(name === "internal" && deps.readTasks ? heldLines(deps.readTasks(), filter) : []),
  ]);
  if (!lines.length)
    return { text: `No record matches "${query}" in the client, internal or domain library.` };
  const more = lines.length - SEARCH_CAP;
  const shown = lines.slice(0, SEARCH_CAP);
  if (more > 0) shown.push(`${more} more: narrow the query, or give kind or status`);
  return { text: shown.join("\n") };
}
