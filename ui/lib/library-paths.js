// Where a project library's records sit, and the refusal of a direct edit of one (#76): records are
// written by the library tool only. One predicate for the in-process approver (session-permissions.js)
// and the PreToolUse hook (plugin/hooks/consequential-gate.mjs). Node builtins + ui/lib pure modules
// only: the hook imports this file. Stated limit: a Bash command that writes a file is not seen.
import { realpathSync } from "node:fs";
import path from "node:path";
import { linkedWorktreeRoots, within } from "./linked-worktrees.js";
import { EDIT_TOOLS, realAsFarAsExists } from "./project-paths.js";
import { loadWorkspace } from "./workspace.js";

/** The client part, relative to the change folder (an issue's worktree, else the project folder;
 * in a workspace the repo of the change). */
export const CLIENT_LIBRARY_DIR = "docs/library";
/** The internal part, relative to the project folder. */
export const INTERNAL_LIBRARY_DIR = ".claude/library";
/** The files the tool keeps at any level of a library: not records an agent writes by hand. */
const RESERVED = new Set(["index.md", "log.md"]);
const LIBRARIES = [CLIENT_LIBRARY_DIR, INTERNAL_LIBRARY_DIR].map((d) => d.split("/"));

/** The refusal of an agent's direct edit of a library record. */
export const LIBRARY_RECORD_DENY =
  "Records are written with the library tool (mcp__ui__library: new, amend, replace), not by " +
  "Edit or Write: the tool checks the record and keeps the library's index. Nothing was written.";

/** Is `rel` (relative to a root, split on the separator) a record path: a file inside a kind
 * folder of a library, or its reserved index.md / log.md? A plain file directly in the library
 * folder (project.md, a flat business-rules.md) is not. Names match in any case (macOS disks).
 * @param {string[]} rel */
function isRecordRel(rel) {
  const parts = rel.map((p) => p.toLowerCase());
  return LIBRARIES.some((lib) => {
    if (parts.length <= lib.length || lib.some((seg, i) => parts[i] !== seg)) return false;
    const rest = parts.slice(lib.length);
    return rest.length > 1 || RESERVED.has(rest[0] ?? "");
  });
}

/** The path with each existing ancestor resolved to its real path and the rest re-attached
 * unchanged, shallowest first: one candidate per existing prefix (the path's depth at most).
 * @param {string} p absolute @returns {string[]} */
function ancestorResolved(p) {
  const parts = p.split(path.sep);
  /** @type {string[]} */
  const out = [];
  for (let i = 2; i <= parts.length; i++) {
    let real;
    try {
      real = realpathSync.native(parts.slice(0, i).join(path.sep));
    } catch {
      break;
    }
    out.push(path.join(real, ...parts.slice(i)));
  }
  return out;
}

/** The roots a library sits under: the project folder, each workspace repo, and the linked
 * worktrees of each. A manifest that cannot be read keeps the project folder alone.
 * @param {string} root resolved @returns {string[]} */
function libraryRoots(root) {
  /** @type {string[]} */ let repos = [];
  try {
    repos = (loadWorkspace(root)?.repos ?? []).map((r) => realAsFarAsExists(r.dir));
  } catch {
    /* broken manifest: the project folder alone */
  }
  const mains = [root, ...repos];
  return [...mains, ...mains.flatMap((m) => linkedWorktreeRoots(m))];
}

/**
 * The refusal for an edit tool's write of a library record, or null when the edit is decided as
 * before. A record path is matched relative to the project folder, a workspace repo, or a linked
 * worktree of either (`<worktree>/docs/library/decisions/x.md`); a folder merely named `library`
 * elsewhere is not one. Relative paths resolve against `base`. The path as given (`..` collapsed),
 * its real path, and each form with one existing ancestor resolved are judged: a library folder or
 * record that is a symlink to a differently named place is refused by its logical path, also when
 * the project is named through a symlinked parent. Git runs only for a path that names a library.
 * @param {{ toolName: string, filePath: unknown, root: string, base?: string }} call
 * @returns {string | null}
 */
export function libraryRecordDeny({ toolName, filePath, root, base = root }) {
  if (!EDIT_TOOLS.has(toolName)) return null;
  if (typeof filePath !== "string" || !filePath || filePath.includes("\0")) return null;
  if (typeof root !== "string" || !path.isAbsolute(root)) return null;
  const logical = path.resolve(base, filePath);
  /** @param {string} t */
  const namesLibrary = (t) => t.toLowerCase().split(path.sep).includes("library");
  if (![logical, realAsFarAsExists(logical)].some(namesLibrary)) return null;
  const targets = [...new Set([logical, ...ancestorResolved(logical)])].filter(namesLibrary);
  const given = path.resolve(root);
  const roots = [...new Set([given, ...libraryRoots(realAsFarAsExists(given))])];
  const hit = targets.some((t) =>
    roots.some((r) => within(t, r) && isRecordRel(path.relative(r, t).split(path.sep))),
  );
  return hit ? LIBRARY_RECORD_DENY : null;
}
