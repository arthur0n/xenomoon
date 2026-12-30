// mcp__ui__library (#76): the one way an agent writes a project record, and its search. new /
// amend / replace run through record-ops; the audience picks the root (internal: the project
// folder's part, refused where git would deliver it; client: the issue's change folder, else held on
// its open flow until `land`, library-tool.hold.js). After each
// write the root is strict-checked and a write that added a problem undone (project-write.js), and a
// client write refreshes that folder's graph. `search`: library-tool.search.js; `land`: library-tool.land.js.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import path from "node:path";
import { AUDIENCES, RECORD_STATUSES } from "../../lib/records.js";
import { amendRecord, createRecord, supersedeRecord } from "../features/library/record-ops.js";
import { PROJECT_LIBRARY_KINDS } from "../features/library/project-library.js";
import {
  checkedWrite,
  newContentRefusal,
  placeRecord,
  refsKindRefusal,
} from "../features/library/project-write.js";
import { refreshGraph } from "./library-tool.graph.js";
import { searchLibraries } from "./library-tool.search.js";
import { landAction } from "./library-tool.land.js";
import { holdAction, issueChangeDir } from "./library-tool.hold.js";

/** @typedef {{ content: { type: "text", text: string }[], isError?: true }} Result */
/**
 * @typedef {object} LibraryDeps
 * @property {string} projectDir  the project folder (the internal part's home)
 * @property {(issue: string | number) => string | null} changeDirFor  the folder a change for that issue is written in, or null (a repo key `x#12`, #265: given as it is)
 * @property {(issue: string | number) => import("../features/library/change-folder.js").RepoFolder[]} [repoFolders]  the
 *   issue's change folder per repo, for `land` (#198); absent: the one of `changeDirFor`
 * @property {string} [by]  `generated.by` of a new record (else record-ops' git-user fallback)
 * @property {(root: string) => string[]} [checkRoot]  the strict root check (default: the gate's checkRoots)
 * @property {string} [domainLibraryDir]  the session's domain library, read by `search` only
 * @property {(dir: string) => string | null} [refreshGraph]  after a client write: refresh `dir`'s
 *   graph, return the result's line or null (default: library-tool.graph.js)
 * @property {() => import("../../lib/types.js").Task[]} [readTasks]  the task board, read by `land`, `search` and a hold
 * @property {() => string[]} [repos]  the project's repo names with their own issue lists, so a repo key `x#12` is read (#265)
 * @property {import("./library-tool.hold.js").HoldDeps["writeFlow"]} [writeFlow]  the store's flow writer, for a hold
 * @property {import("./library-tool.hold.js").HoldDeps["broadcast"]} [broadcast]  the board to the browser after a hold
 * @property {() => boolean} [buildOutside]  built outside the hub (#294): a client new is always held, an amend or replace goes to `editOutside`
 * @property {import("./library-tool.hold.js").HoldDeps["postRecords"]} [postRecords]  after a hold: post the record comments
 * @property {(input: LibraryInput, write: (root: string) => string[]) => { text: string } | { refused: string }} [editOutside]
 *   an outside client amend or replace: `write` runs the action on a library root (record-comments.edit.js)
 * @property {(repo: string | undefined) => import("../../lib/own-folder-changes.js").OwnFolderLibrary} [ownFolder]
 *   a client record with no issue (#334): the repo's own folder in the setup chat or on the owner's order, else null
 * @property {(input: LibraryInput) => Promise<string | null>} [askOwnFolder]  the setup chat's card
 *   (own-folder-gate.js askSetupYes) before such a write: null on the owner's yes, else the refusal
 */
/**
 * @typedef {object} LibraryInput
 * @property {"new" | "amend" | "replace" | "search" | "land"} action
 * @property {string} [query] @property {string} [_by]  the calling agent, stamped by ui-control.js
 * @property {string} [audience] @property {number | string} [issue]
 * @property {string} [kind] @property {string} [slug] @property {string} [title]
 * @property {string} [description] @property {string[]} [tags] @property {string} [status]
 * @property {string} [why] @property {string} [context] @property {string} [rejected]
 * @property {string} [consequences] @property {string} [ref] @property {string} [newRef]
 * @property {string} [note] @property {string} [via] @property {boolean} [keepSections]
 * @property {string} [repo]  a held client record: the workspace child it lands in (#198)
 */

export const ACTIONS = /** @type {const} */ (["new", "amend", "replace", "search", "land"]);

/** The refusal when the change in the repo's own folder cannot be listed (#334). */
const OWN_LIST_UNSAVED =
  "the change could not be listed (another process holds the list of the repo's own folder changes): nothing was written; try again";

/** @param {string} text @returns {Result} */
const fail = (text) => ({
  content: [{ type: "text", text: `library refused: ${text}` }],
  isError: true,
});

/**
 * The root a record goes to and the folder its path is shown from, or the refusal text.
 * @param {LibraryInput} input @param {LibraryDeps} deps
 */
function place(input, deps) {
  const at = issueChangeDir(input.issue, deps);
  if ("refused" in at) return at.refused;
  // A client record with no issue, in the setup chat or on the owner's order (#334): the repo's own folder.
  const own = !at.changeDir && input.audience === "client" && (input.issue === undefined || input.issue === "") ? deps.ownFolder?.(input.repo) : null; // prettier-ignore
  if (own && "refused" in own) return { ownRefused: own.refused };
  const placed = placeRecord(
    input.audience,
    { projectDir: deps.projectDir, changeDir: own ? own.dir : at.changeDir },
    "a client record needs the issue's change folder: give `issue`, the number of an issue whose change has its folder",
  );
  return typeof placed === "string" || !own ? placed : { ...placed, listOwn: own.list };
}

/** The challenge in the tool's words, or null. @param {LibraryInput} i */
function challengeRefusal(i) {
  if (i.rejected !== undefined || i.consequences !== undefined || i.keepSections) return null;
  return "a change must say what was rejected and what follows: give `rejected`, `consequences`, or `keepSections: true` to confirm those sections stay as they are";
}

/** What `new` is missing, in the tool's words, or null. @param {LibraryInput} i */
function newRefusal(i) {
  if (!i.slug || !i.description) return "`new` needs `slug` and `description` (the decision line)";
  return newContentRefusal(i);
}

/** What the input is missing for its action, in the tool's words, or null. @param {LibraryInput} i */
function inputRefusal(i) {
  if (i.action === "new") return newRefusal(i);
  if (i.action === "amend" && !i.note) return "`amend` needs `note`: what changed";
  if (i.action === "replace" && !i.newRef)
    return "`replace` needs `newRef`: the record (kind/slug) that replaces `ref`; write it first with `new`";
  const kind = refsKindRefusal([i.ref, i.newRef, i.via]);
  if (kind) return kind;
  if (!i.ref) return `\`${i.action}\` needs \`ref\`: the record as kind/slug`;
  return challengeRefusal(i);
}

/**
 * Run the action through record-ops; returns the `kind/slug` of every record it wrote.
 * @param {LibraryInput} i @param {string} root @param {string | undefined} by @returns {string[]}
 */
function runAction(i, root, by) {
  const lib = { root, domainRoot: null };
  const sections = {
    rejected: i.rejected,
    consequences: i.consequences,
    keepSections: i.keepSections,
  };
  if (i.action === "amend")
    return [amendRecord(lib, { ref: String(i.ref), note: i.note, via: i.via, ...sections }).target];
  if (i.action === "replace") {
    const r = supersedeRecord(lib, {
      oldRef: String(i.ref),
      newRef: String(i.newRef),
      note: i.note,
      ...sections,
    });
    return [r.old, r.next];
  }
  const kind = String(i.kind);
  const slug = String(i.slug);
  const body = {
    why: i.why,
    context: i.context,
    rejected: i.rejected,
    consequences: i.consequences,
  };
  const description = String(i.description);
  const { title, tags, status, audience } = i;
  createRecord(lib, { kind, slug, description, title, tags, status, by, audience, sections: body });
  return [`${kind}/${slug}`];
}

/** A client `new` with no change folder to write in: held on its issue's flow, or refused there.
 * @param {LibraryInput} i */
const holds = (i) => i.action === "new" && i.audience === "client";

/**
 * The hold of a client `new` (library-tool.hold.js), after the same input checks as a direct write.
 * @param {LibraryInput} input @param {LibraryDeps} deps @param {string | undefined} by @returns {Result}
 */
function holdResult(input, deps, by) {
  const bad = inputRefusal(input);
  if (bad) return fail(bad);
  const held = holdAction(input, deps, by);
  return "refused" in held ? fail(held.refused) : { content: [{ type: "text", text: held.text }] };
}

/**
 * An outside client amend or replace (#294): run on a temp copy of the library on main, each
 * changed record posted as its issue comment; no file in the repo folder.
 * @param {LibraryInput} input @param {LibraryDeps} deps @param {string | undefined} by @returns {Result}
 */
function editResult(input, deps, by) {
  const bad = inputRefusal(input);
  if (bad) return fail(bad);
  if (!deps.editOutside) return fail("this session cannot post a record comment: amend or replace a client record from a hub session"); // prettier-ignore
  const res = deps.editOutside(input, (root) => runAction(input, root, by));
  return "refused" in res ? fail(res.refused) : { content: [{ type: "text", text: res.text }] };
}

/** Built outside the hub (#294): no client file in the repo folder; the builder gets each one as
 * an issue comment (a new one held on the flow, an amend or replace posted from main). Null for
 * every other write. @param {LibraryInput} input @param {LibraryDeps} deps @param {string | undefined} by */
function outsideWrite(input, deps, by) {
  if (input.audience !== "client" || !deps.buildOutside?.()) return null;
  return holds(input) ? holdResult(input, deps, by) : editResult(input, deps, by);
}

/**
 * The graph refresh of the folder a client record was written in, as zero or one result line. A
 * refresh that throws is reported and never undoes the write.
 * @param {string} dir @param {LibraryDeps} deps @returns {string[]}
 */
function graphLine(dir, deps) {
  try {
    const line = (deps.refreshGraph ?? refreshGraph)(dir);
    return line ? [line] : [];
  } catch (e) {
    return [
      `graph: refresh failed (the record is written): ${e instanceof Error ? e.message : String(e)}`,
    ];
  }
}

/** The result of a call that writes no record here: an unknown action, `search`, `land`; else null.
 * @param {LibraryInput} input @param {LibraryDeps} deps @returns {Result | null} */
function notAWrite(input, deps) {
  if (!ACTIONS.some((a) => a === input.action))
    return fail(`\`action\` must be one of ${ACTIONS.join(", ")}`);
  if (input.action === "search") {
    const found = searchLibraries(input, deps);
    return found.refused ? fail(found.text) : { content: [{ type: "text", text: found.text }] };
  }
  if (input.action === "land") {
    const res = landAction(input, deps, (dir) => graphLine(dir, deps));
    return "refused" in res ? fail(res.refused) : { content: [{ type: "text", text: res.text }] };
  }
  return null;
}

/**
 * The tool's work: refuse, or write through record-ops, check the root, undo a write that added a
 * problem (a problem already there before the write never undoes it). Never throws.
 * @param {LibraryInput} input @param {LibraryDeps} deps @returns {Result}
 */
export function runLibrary(input, deps) {
  try {
    const other = notAWrite(input, deps);
    if (other) return other;
    const by = input._by ? `agent:${input._by}` : deps.by;
    const outside = outsideWrite(input, deps, by);
    if (outside) return outside;
    const at = place(input, deps);
    if (typeof at === "string") return holds(input) ? holdResult(input, deps, by) : fail(at);
    if ("ownRefused" in at) return fail(String(at.ownRefused));
    const bad = inputRefusal(input);
    if (bad) return fail(bad);
    // Listed before the write: a change that cannot be listed is not made (#334).
    if ("listOwn" in at && !at.listOwn()) return fail(OWN_LIST_UNSAVED);
    const done = checkedWrite(at.root, () => runAction(input, at.root, by), deps.checkRoot);
    if ("refused" in done) return fail(done.refused);
    const shown = done.wrote.map((r) => path.relative(at.base, path.join(at.root, `${r}.md`)));
    shown.push(`audience: ${input.audience}`);
    // Internal records are in no graph by design (#76 design review row 4).
    if (input.audience === "client") shown.push(...graphLine(at.base, deps));
    return { content: [{ type: "text", text: shown.join("\n") }] };
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
}

/** One call of the tool: a client write with no issue that the setup chat makes in the repo's own
 * folder asks the owner's yes first, one card for the record, its index and its log (#334); under
 * the owner's order no card. @param {LibraryInput} input @param {LibraryDeps} deps
 * @returns {Promise<Result>} */
export async function libraryCall(input, deps) {
  const write = ["new", "amend", "replace"].includes(input.action) && input.audience === "client";
  const noIssue = input.issue === undefined || input.issue === "";
  if (write && noIssue && deps.askOwnFolder && !deps.buildOutside?.() && !inputRefusal(input)) {
    const own = deps.ownFolder?.(input.repo);
    const no = own && "setup" in own && own.setup ? await deps.askOwnFolder(input) : null;
    if (no) return fail(no);
  }
  return runLibrary(input, deps);
}

/** @param {LibraryDeps} deps */
export function makeLibraryTool(deps) {
  const text = z.string();
  return tool(
    "library",
    "Write or find a project record (the only way to write one). action `search`: query, " +
      "kind?, status?, issue? (reads the issue's change folder instead of the project's client " +
      "part); lists hits from the client, internal and domain libraries. `new`: kind (business-rules, " +
      "decisions or findings), slug (kebab-case), title, description (the decision line), why " +
      "(required), context/rejected/consequences (optional). `amend`: ref (kind/slug), note, " +
      "via?, and rejected, consequences or keepSections. `replace`: ref (the old record), newRef " +
      "(written first with `new`), note?, and rejected, consequences or keepSections. Every " +
      "write needs audience: `client` (written in the issue's change folder; give issue) or " +
      "`internal` (written in the project folder, never delivered). Returns the record's path. " +
      "A client `new` for an issue whose flow is open but has no change folder yet is held on " +
      "that issue (the same kind/slug again replaces it) and written at Build by `land`; when " +
      "the project has several repos, give repo (the repo's name) so land knows its folder. " +
      "`land`: issue; writes the issue's approved client decisions to keep and held records into " +
      "its change folder (again after a change: changed ones rewritten, dropped ones removed). " +
      "In a project built outside the hub a client record is not written to the repo: it is " +
      "posted as a comment on the issue for the builder's commit.",
    {
      action: z.enum(ACTIONS),
      audience: z.enum(AUDIENCES).optional().describe("Required by new, amend and replace"),
      query: text.optional().describe("search: a word or phrase"),
      issue: z
        .union([z.number().int(), z.string()])
        .optional()
        .describe("The issue whose change folder holds a client record, e.g. 84"),
      kind: text.optional().describe(`new: one of ${PROJECT_LIBRARY_KINDS.join(", ")}`),
      slug: text.optional(),
      title: text.optional(),
      description: text.optional().describe("The decision line: one sentence"),
      tags: z.array(text).optional(),
      status: z.enum(RECORD_STATUSES).optional().describe("new: draft or stable; search: any"),
      why: text.optional().describe("`## Why` text, required by `new` (at most 3 lines)"),
      context: text.optional(),
      rejected: text.optional(),
      consequences: text.optional(),
      ref: text.optional().describe("kind/slug of the record to amend or replace"),
      newRef: text.optional().describe("kind/slug of the replacing record (replace)"),
      note: text.optional().describe("What changed (amend; replace's log line)"),
      via: text.optional().describe("kind/slug of a record that carries the amendment"),
      keepSections: z.boolean().optional(),
      repo: text.optional().describe("A held client `new`: the repo (workspace child) it lands in"),
      _by: text.optional().describe("internal — server-set; ignore"),
    },
    async (input) => libraryCall(input, deps),
  );
}
