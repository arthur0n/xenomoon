// A write into a project's library (#76), one home for the session tool (mcp-tools/library-tool.js)
// and the records CLI (`--project`): the kind and audience refusals, the root a record goes to
// (internal: the project folder, refused where git would deliver it; client: the change folder),
// and the checked write: strict root check after it; a write that added a problem, or threw, is
// undone from its journal, touching only what it wrote (project-write.undo.js).
import { AUDIENCES } from "../../../lib/records.js";
import { checkRoots } from "./library-io.js";
import { leftText, undo } from "./project-write.undo.js";
import {
  PROJECT_LIBRARY_KINDS,
  clientLibraryRoot,
  internalLibraryRefusal,
  internalLibraryRoot,
} from "./project-library.js";
import { journaled, newJournal } from "./safe-path.js";

/** Refusal text when `kind` is not a project library kind, else null. @param {string | undefined} kind */
export function kindRefusal(kind) {
  if (PROJECT_LIBRARY_KINDS.some((k) => k === kind)) return null;
  return `kind \`${kind ?? ""}\` is not a project library kind: use one of ${PROJECT_LIBRARY_KINDS.join(", ")}`;
}

/** The first kind refusal among `kind/slug` refs (undefined ones skipped), or null.
 * @param {(string | undefined)[]} refs */
export function refsKindRefusal(refs) {
  for (const ref of refs) {
    if (ref === undefined) continue;
    const why = kindRefusal(ref.split("/")[0]);
    if (why) return why;
  }
  return null;
}

/** What a new project record's content lacks, or null. @param {{ kind?: string, why?: string, status?: string }} r */
export function newContentRefusal(r) {
  if (!r.why?.trim()) return "`new` needs `why`: the text of the record's `## Why` section";
  if (r.status === "deprecated") return "`new` takes status `draft` or `stable`";
  return kindRefusal(r.kind);
}

/**
 * The root a record of `audience` goes to and the folder its path is shown from, or the refusal.
 * @param {string | undefined} audience
 * @param {{ projectDir: string, changeDir: string | null }} dirs
 * @param {string} noChangeDir  the refusal of a client record when `changeDir` is null
 * @returns {{ root: string, base: string } | string}
 */
export function placeRecord(audience, { projectDir, changeDir }, noChangeDir) {
  if (!AUDIENCES.some((a) => a === audience))
    return "`audience` is required: `client` (the client may read it) or `internal` (never delivered)";
  if (audience === "internal") {
    const why = internalLibraryRefusal(projectDir);
    return why ?? { root: internalLibraryRoot(projectDir), base: projectDir };
  }
  if (!changeDir) return noChangeDir;
  return { root: clientLibraryRoot(changeDir), base: changeDir };
}

/** The gate's strict check of one root, index drift included (nothing written). @param {string} root */
const gateCheck = (root) => checkRoots([root], false, { strict: true }).errors;

/**
 * Run `write` on `root`, then strict-check the root: a write that added a problem (one already
 * there before never counts) is undone and its problems returned as the refusal text. A write
 * that throws, or whose check after it throws, is undone too and its error rethrown. What the write changed is what the write
 * primitives recorded in `journal` while it ran (safe-path.js), never a diff of the tree; the
 * undo touches each path only while it still holds what the write left (else it is named). A
 * caller that must undo later (land, after the board is saved) passes its own `journal`.
 * @template T
 * @param {string} root @param {() => T} write
 * @param {(root: string) => string[]} [check]  default: the gate's strict check
 * @param {import("./safe-path.js").Journal} [journal]
 * @returns {{ wrote: T } | { refused: string }}
 */
export function checkedWrite(root, write, check = gateCheck, journal = newJournal(root)) {
  const before = new Set(check(root));
  /** @type {T} */
  let wrote;
  /** @type {string[]} */
  let added;
  try {
    wrote = journaled(journal, write);
    added = check(root).filter((p) => !before.has(p));
  } catch (e) {
    const left = undo(journal);
    if (e instanceof Error && left.length) e.message += `\n(undone${leftText(left)})`;
    throw e;
  }
  if (!added.length) return { wrote };
  const left = undo(journal);
  return {
    refused: `the write added problems to the library and was undone:\n  ${added.join("\n  ")}${leftText(left)}`,
  };
}
