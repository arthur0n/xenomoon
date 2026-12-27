// The stored records of one issue (#76 tech design 6-7, design review row 3): its "decisions to keep"
// and the records held on its flow. Client ones into the change folder (the library tool's `land`),
// internal ones into the project folder at approval. One rule: write or bring in line only the files
// this issue's land wrote (listed on its flow, `landed` / `landedInternal`, AND `generated.by` = landBy).
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { parseFrontmatter } from "../../../lib/frontmatter.js";
import { sameRecord } from "./land.compare.js";
import { keepRecords, keepSpec, landBy } from "../tasks/design-record.keep.js";
import { findOpenFlow } from "../tasks/flow-task.js";
import { folderIssue } from "../../../lib/issue-ref.js";
import {
  PROJECT_LIBRARY_KINDS,
  clientLibraryRoot,
  internalLibraryRefusal,
  internalLibraryRoot,
} from "./project-library.js";
import { checkedWrite } from "./project-write.js";
import { leftText, undo } from "./project-write.undo.js";
import { readLibrary, syncIndex } from "./library-io.js";
import { absentCount, entryId, entryIn, entryKey, landTargets, listedFor, stamped } from "./land.repo.js"; // prettier-ignore
import { reindex } from "./record-ops.js";
import { renderRecord } from "./record-ops.text.js";
import { RecordRefusal, newJournal, safeRemove, safeWrite } from "./safe-path.js";

export { landBy };

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/types.js").FlowState} FlowState */
/** @typedef {import("../../../lib/types.js").HeldRecord} HeldRecord */
/** @typedef {import("../../../lib/types.js").LandedEntry} LandedEntry */
/** `kept`: own files changed after their land whose record left the sources: left in place, still listed.
 * `indexed`: kinds whose index land rebuilt with no record of that kind written or removed.
 * @typedef {{ written: string[], unchanged: string[], removed: string[], kept: string[], indexed: string[] }} Landed */
/** One stored record as land writes it; `id` is `kind/slug`; `repo`: the workspace child it lands in (#198).
 * @typedef {{ id: string, kind: string, slug: string, title?: string, description: string,
 *   audience: "client" | "internal", status?: string, tags?: string[], repo?: string,
 *   sections: { why?: string, context?: string, rejected?: string, consequences?: string } }} LandRecord */

/** The store's flow writer (tasks-store.js writeFlowRecord): how a land records what it wrote.
 * @typedef {(issue: string, fn: (flow: FlowState) => { state?: FlowState, error?: string }) =>
 *   { state: FlowState } | { error: string }} FlowWriter */
/** @type {FlowWriter | null} */
let storeWriter = null;
/** Set by tasks-store.js when it loads (it imports this file, so this file cannot import it).
 * @param {FlowWriter} w */
export function useFlowWriter(w) {
  storeWriter = w;
}

/** The renderer's input for a stored record. @param {LandRecord} r */
const recordSpec = (r) => ({
  kind: r.kind,
  slug: r.slug,
  title: r.title,
  description: r.description,
  status: r.status,
  tags: r.tags,
  audience: r.audience,
  sections: r.sections,
});

/** A held record as land writes it (always a client record). @param {HeldRecord} h @returns {LandRecord} */
export const heldLandRecord = (h) => ({ id: `${h.kind}/${h.slug}`, audience: "client", ...h });

/** A Design's decisions to keep as land writes them (stable `decisions`).
 * @param {import("../../../lib/types.js").DesignKeep[]} keep @param {string} issue @returns {LandRecord[]} */
const keepLandRecords = (keep, issue) =>
  keepRecords(keep, issue).map(
    (k) => /** @type {LandRecord} */ ({ id: k.id, ...keepSpec(k), ...(k.repo ? { repo: k.repo } : {}) }), // prettier-ignore
  );

/**
 * The one source list of an issue's stored records: the approved decisions to keep, then the
 * records held on the flow. @param {FlowState} flow @param {string} issue @returns {LandRecord[]}
 */
export function landSources(flow, issue) {
  return [...keepLandRecords(flow.design?.keep ?? [], issue), ...(flow.held ?? []).map(heldLandRecord)]; // prettier-ignore
}

/** The text land writes for `r` (the one renderer, record-ops.text.js).
 * THROWS a RecordRefusal with createRecord's refusal (slug shape, the strict check of the text).
 * @param {LandRecord} r @param {string | number} issue */
export function rendered(r, issue) {
  const out = renderRecord(recordSpec(r), landBy(issue));
  if ("refused" in out) throw new RecordRefusal(out.refused);
  return out.text;
}

/** The refusal head of two stored records of one id (also the record comments', #294).
 * @param {string | number} issue @param {string} id */
export const storedTwice = (issue, id) =>
  `issue ${issue} stores ${id} twice (a decision to keep and a held record): give the held record another slug`;

/** sha256 of `bytes`, hex. @param {string | Buffer} bytes */
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** A land list as `kind/slug` → the sha256 land wrote (null: the old string-only form or an
 * earlier flow's file, hash unknown) and whether it is an earlier flow's (#214).
 * @param {LandedEntry[]} listed @returns {Map<string, { sha: string | null, earlier: boolean }>} */
const hashesOf = (listed) =>
  new Map(
    listed.map((e) =>
      typeof e === "string"
        ? [e, { sha: null, earlier: false }]
        : [e.id, { sha: e.sha256, earlier: e.earlier === true }],
    ),
  );

/** The land-list entry of an earlier flow's file (#214): its hash unknown, so never removed or
 * rewritten (also by land code that predates `earlier`). @param {string} id @returns {LandedEntry} */
const earlierEntry = (id) => ({ id, sha256: null, earlier: true });

/** The refusal when the own file `file` was changed after it was landed. @param {string} file */
export const amendedText = (file) =>
  `${file} was changed after it was landed. To keep the change, leave the file and remove this decision from the design (approve the design again); to drop the change, delete the file and run land again.`;

/** The refusal when a landed client file whose decision is now internal was changed after land.
 * @param {string} file */
export const nowInternalText = (file) =>
  `This decision is now internal and its client copy was changed after it was landed: move what you want to keep into the internal record with the library tool (amend), then delete the file ${file} and run land again.`;

/** The refusal when an earlier flow's file (#214) differs from the record the current flow stores
 * under its id. @param {string} file */
export const earlierText = (file) =>
  `${file} was landed by an earlier flow of this issue and differs from the record this flow stores: land never rewrites it. To keep the file, remove this record from this flow (approve the design again); to replace it, change it with the library tool (amend) or delete the file, then run land again.`;

/** `earlier`: written by an earlier flow of the issue (#214): never removed, never rewritten.
 * @typedef {{ text: string, sha: string, landedSha: string | null, earlier: boolean }} OwnFile */

/** An own file changed after its land: its bytes differ from the hash land wrote (a known hash only).
 * @param {OwnFile} f */
const amended = (f) => f.landedSha !== null && f.sha !== f.landedSha;

/** An own file whose record left the sources is removed by land when its bytes are the ones its
 * land wrote (else kept). @param {OwnFile} f */
const removable = (f) => f.landedSha === f.sha;

/**
 * The files the land of `issue` wrote under `root`: `kind/slug` → text, current sha, landed sha. Own = a record file in a
 * project kind folder whose `generated.by` is exactly landBy(issue). One whose `kind/slug` is not in
 * `listed` (what the land recorded on the flow) was written by an earlier flow of the issue (#214):
 * adopted as `earlier`, hash unknown. Its name plays no part (a held record keeps its slug, without
 * the `<issue>-` prefix of a decision to keep).
 * @param {string} root @param {string | number} issue @param {LandedEntry[]} listed
 */
function ownFiles(root, issue, listed) {
  const hashes = hashesOf(listed);
  /** @type {Map<string, OwnFile>} */
  const own = new Map();
  for (const kind of PROJECT_LIBRARY_KINDS) {
    const dir = path.join(root, kind);
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      if (!f.endsWith(".md")) continue;
      const bytes = readFileSync(path.join(dir, f));
      const text = bytes.toString("utf8");
      const gen = /** @type {{ by?: unknown } | undefined} */ (
        parseFrontmatter(text).data?.generated
      );
      const id = `${kind}/${f.slice(0, -3)}`;
      if (gen?.by !== landBy(issue)) continue;
      const h = hashes.get(id) ?? { sha: null, earlier: true };
      own.set(id, { text, sha: sha256(bytes), landedSha: h.sha, earlier: h.earlier });
    }
  }
  return own;
}

/** What landing `records` under `root` would change with every text rendered and checked, and
 * the new land list (each record's `kind/slug` with the sha256 of its file), or the refusal (a
 * file of a record's name that this issue's land did not write; two stored records of one id; a
 * record that cannot be written; an own file to rewrite whose bytes are not the ones its land
 * wrote, or that an earlier flow wrote: `earlierText`). An own file to remove whose bytes are not
 * the ones its land wrote is kept: left in place and still listed. An earlier flow's file is
 * never removed (#214).
 * A landed file whose record is now in `nowInternal` (the issue's internal sources) and that is not
 * removable refuses: its changed client copy is neither delivered silently nor deleted.
 * @param {string} root @param {string | number} issue @param {LandRecord[]} records
 * @param {LandedEntry[]} listed @param {Set<string>} nowInternal */
function landPlan(root, issue, records, listed, nowInternal) {
  const own = ownFiles(root, issue, listed);
  /** @type {Landed} */
  const plan = { written: [], unchanged: [], removed: [], kept: [], indexed: [] };
  /** @type {Map<string, string>} */
  const texts = new Map();
  /** @type {LandedEntry[]} */
  const next = [];
  for (const [i, r] of records.entries()) {
    if (records.findIndex((o) => o.id === r.id) !== i)
      return { refused: `${storedTwice(issue, r.id)}; nothing written` };
    const file = path.join(root, `${r.id}.md`);
    if (existsSync(file) && !own.has(r.id))
      return { refused: `${file} exists and was not written for issue ${issue}: rename or remove it; nothing written` }; // prettier-ignore
    const text = rendered(r, issue);
    const old = own.get(r.id);
    if (old && sameRecord(old.text, text)) {
      plan.unchanged.push(r.id);
      next.push(old.earlier ? earlierEntry(r.id) : { id: r.id, sha256: old.landedSha ?? old.sha });
      continue;
    }
    if (old?.earlier) return { refused: earlierText(file) };
    if (old && (old.landedSha === null || amended(old))) return { refused: amendedText(file) };
    texts.set(r.id, text);
    plan.written.push(r.id);
    next.push({ id: r.id, sha256: sha256(text) });
  }
  const stored = new Set(records.map((r) => r.id));
  const stuck = [...own].find(([id, f]) => !f.earlier && !stored.has(id) && nowInternal.has(id) && !removable(f)); // prettier-ignore
  if (stuck) return { refused: nowInternalText(path.join(root, `${stuck[0]}.md`)) };
  planRemovals(own, stored, plan, next);
  return { plan, texts, next };
}

/** Each own file whose record left the sources: removed when its bytes are the ones its land
 * wrote, else kept (left in place and still listed). An earlier flow's file stays listed as it is.
 * @param {Map<string, OwnFile>} own @param {Set<string>} stored @param {Landed} plan
 * @param {LandedEntry[]} next */
function planRemovals(own, stored, plan, next) {
  for (const [id, old] of own) {
    if (stored.has(id)) continue;
    if (old.earlier) next.push(earlierEntry(id));
    else if (removable(old)) plan.removed.push(id);
    else {
      plan.kept.push(id);
      next.push(old.landedSha === null ? id : { id, sha256: old.landedSha });
    }
  }
}

/** The distinct kinds of `kind/slug` ids. @param {string[]} ids @returns {string[]} */
const kindsOf = (ids) => [...new Set(ids.map((id) => String(id.split("/")[0])))];

/** Of `kinds`, those whose index under `root` does not match its record files (`syncIndex`, no
 * write), or is missing beside a record file: what land rebuilds even when no record changes.
 * @param {string} root @param {string[]} kinds @returns {string[]} */
function staleIndexes(root, kinds) {
  return readLibrary(root, { strict: false })
    .filter((kd) => kinds.includes(kd.kind))
    .filter((kd) => (kd.hasIndex ? syncIndex(kd, false) : kd.bodies.size > 0))
    .map((kd) => kd.kind);
}

/**
 * Write or bring in line the records of one issue under `root`: every record rendered and checked
 * first, then a new or changed record (re)written, an own file no longer in `records` removed, the
 * rest untouched; all through the checked write (a write that adds a library problem, or throws,
 * is undone). Never writes when nothing changes. `listed`: what this land wrote before; the result
 * gives the new list. Every change is recorded in `journal`, so the caller can still undo it.
 * @param {string} root @param {string | number} issue @param {LandRecord[]} records
 * @param {LandedEntry[]} listed @param {(root: string) => string[]} [check]  the strict root check
 * @param {import("./safe-path.js").Journal} [journal]
 * @param {Set<string>} [nowInternal]  ids of the issue's internal sources (landPlan)
 * @returns {{ landed: Landed, listed: LandedEntry[] } | { refused: string }}
 */
export function landRecords(
  root,
  issue,
  records,
  listed,
  check,
  journal = newJournal(root),
  nowInternal = new Set(),
) {
  try {
    const p = landPlan(root, issue, records, listed, nowInternal);
    if (!p.plan) return { refused: p.refused };
    const { plan, texts, next } = p;
    const changed = kindsOf([...plan.removed, ...plan.written]);
    const held = kindsOf([...records.map((r) => r.id), ...listed.map(entryId)]);
    plan.indexed = staleIndexes(root, held).filter((k) => !changed.includes(k));
    if (!changed.length && !plan.indexed.length) return { landed: plan, listed: next };
    const done = checkedWrite(
      root,
      () => {
        for (const id of plan.removed) safeRemove(root, path.join(root, `${id}.md`));
        for (const id of plan.written) safeWrite(root, path.join(root, `${id}.md`), String(texts.get(id))); // prettier-ignore
        for (const kind of [...changed, ...plan.indexed]) reindex(root, kind);
      },
      check,
      journal,
    );
    return "refused" in done ? done : { landed: plan, listed: next };
  } catch (e) {
    if (e instanceof RecordRefusal) return { refused: e.message };
    throw e;
  }
}

/** The result lines of a land: written, unchanged, removed (an empty group left out).
 * @param {Landed} l @param {string} where @param {string} [what]  the heading's subject */
export function landedText(l, where, what = "decisions to keep") {
  const lines = [`${what} in ${where}:`];
  const label = { written: "written", unchanged: "unchanged", removed: "removed", kept: "kept (changed after land)", indexed: "index rebuilt" }; // prettier-ignore
  for (const k of /** @type {const} */ (["written", "unchanged", "removed", "kept", "indexed"]))
    if (l[k].length) lines.push(`  ${label[k]}: ${l[k].join(", ")}`);
  if (lines.length === 1) lines.push("  none");
  return lines.join("\n");
}

/** The stored records of the open flow of `issue` with `audience`, or null when it has no open flow.
 * @param {Task[]} tasks @param {string} issue @param {"client" | "internal"} audience */
export function storedRecords(tasks, issue, audience) {
  const open = findOpenFlow(tasks, issue);
  if (!open) return null;
  if (!open.flow) return [];
  return landSources(open.flow, issue).filter((r) => r.audience === audience);
}

/** `whyNoChangeDir`: when `changeDirFor` gives null, what is missing and what to do (change-folder.js).
 * `repoFolders`: the issue's change folder in each repo (`repoChangeFolders`, #198); without it the
 * one folder of `changeDirFor` is used and a record's `repo` plays no part. Each takes the issue
 * as `folderIssue` gives it: a repo key `x#12` as text (#265: its folder is `<checkout>-x-12`).
 * @typedef {{ readTasks: () => Task[], changeDirFor: (issue: string | number) => string | null,
 *   whyNoChangeDir?: (issue: string | number) => string,
 *   repoFolders?: (issue: string | number) => import("./change-folder.js").RepoFolder[],
 *   check?: (root: string) => string[], writeFlow?: FlowWriter }} LandDeps */

/** The issue's change folder per repo: `repoFolders`, else the one of `changeDirFor` (no name).
 * @param {string} issue @param {LandDeps} deps @returns {import("./change-folder.js").RepoFolder[]} */
const foldersOf = (issue, deps) =>
  deps.repoFolders?.(folderIssue(issue)) ?? [{ name: null, dir: deps.changeDirFor(folderIssue(issue)), why: "" }]; // prettier-ignore

/** The refusal when issue `issue` has no change folder. @param {string} issue */
export const noChangeDirText = (issue) =>
  `issue ${issue} has no worktree, and the flow records no branch for work in the project folder: make it with \`issuekit worktree ${issue}\`, then land again; nothing written`;

/** The refusal when issue `issue` has no change folder: `whyNoChangeDir`'s reason, else the
 * generic text. @param {string} issue @param {LandDeps} deps */
function noChangeDirRefusal(issue, deps) {
  const why = deps.whyNoChangeDir?.(folderIssue(issue));
  return why ? `${why}; nothing written` : noChangeDirText(issue);
}

/** A flow-writer callback's outcome that changes nothing on the board. */
const UNCHANGED = "\u0000unchanged";

/**
 * `landRecords` under each of `roots` with its own records (`picked[i]`) and the land-list entries
 * of its repo (`names[i]`, `listedFor`), one land list for all: each root's list stamped with its
 * repo, one entry per repo + id; an entry of a repo not landed now is kept as it is. A refusal under
 * one root undoes what the roots before it wrote.
 * @param {string[]} roots @param {string} issue @param {LandRecord[][]} picked
 * @param {LandedEntry[]} listed
 * @param {{ check?: (root: string) => string[], journals: import("./safe-path.js").Journal[], nowInternal?: Set<string>, names?: (string | null)[] }} o
 * @returns {{ landed: Landed[], listed: LandedEntry[] } | { refused: string }}
 */
function landEach(roots, issue, picked, listed, o) {
  /** @type {Landed[]} */
  const landed = [];
  /** @type {LandedEntry[]} */
  const next = [];
  for (const [i, root] of roots.entries()) {
    const name = o.names?.[i] ?? null;
    const r = landRecords(root, issue, picked[i] ?? [], listedFor(listed, name), o.check, o.journals[i], o.nowInternal); // prettier-ignore
    if ("refused" in r) {
      const left = o.journals.flatMap((j) => undo(j));
      return { refused: left.length ? `${r.refused}; the other repos' change was undone except:${leftText(left)}` : r.refused }; // prettier-ignore
    }
    landed.push(r.landed);
    for (const e of r.listed.map((x) => stamped(x, name)))
      if (!next.some((x) => entryKey(x) === entryKey(e))) next.push(e);
  }
  const away = listed.filter((e) => !(o.names ?? [null]).some((n) => entryIn(e, n)));
  return { landed, listed: [...next, ...away] };
}

/**
 * Land under each of `roots` inside the store's flow write: the records of `pick(flow)` (one list
 * per root), the list of what land wrote kept on the flow at `key` in the same write; nothing
 * written to the board on a refusal or when the list is unchanged. The library change stays
 * reversible until the board is saved: when the flow writer throws, or refuses the new state, it
 * is undone from its journals.
 * @param {FlowWriter} writeFlow @param {string} issue @param {string[]} roots
 * @param {(flow: FlowState) => LandRecord[][] | string} pick  the records per root, or a refusal text
 * @param {"landed" | "landedInternal"} key
 * @param {((root: string) => string[]) | undefined} check
 * @param {(flow: FlowState) => Set<string>} [internalOf]  the ids of the flow's internal sources
 * @param {(string | null)[]} [names]  the repo of each root (`landEach`)
 * @returns {{ landed: Landed[] } | { refused: string }}  `landed`: one per root
 */
function landOnFlow(writeFlow, issue, roots, pick, key, check, internalOf, names) {
  /** @type {{ landed: Landed[] } | { refused: string } | undefined} */
  let out;
  let pending = false;
  const journals = roots.map((root) => newJournal(root));
  /** @type {ReturnType<FlowWriter>} */
  let res;
  try {
    res = writeFlow(issue, (flow) => {
      const listed = flow[key] ?? [];
      const picked = pick(flow);
      if (typeof picked === "string") {
        out = { refused: picked };
        return { error: picked };
      }
      const nowInternal = internalOf?.(flow);
      const r = landEach(roots, issue, picked, listed, { check, journals, nowInternal, names });
      out = "refused" in r ? r : { landed: r.landed };
      if ("refused" in r) return { error: r.refused };
      if (JSON.stringify(r.listed) === JSON.stringify(listed)) return { error: UNCHANGED };
      pending = true;
      return { state: { ...flow, [key]: r.listed } };
    });
  } catch (e) {
    return { refused: notRecorded(issue, e, journals) };
  }
  if (pending && "error" in res) return { refused: notRecorded(issue, res.error, journals) };
  if (out) return out;
  return { refused: "error" in res ? res.error : `issue ${issue}: nothing written` };
}

/** The refusal when the board could not record a land: the library change undone from `journals`.
 * @param {string} issue @param {unknown} e @param {import("./safe-path.js").Journal[]} journals */
function notRecorded(issue, e, journals) {
  const left = journals.flatMap((j) => undo(j));
  const head = `issue ${issue}: the task board did not record the land (${e instanceof Error ? e.message : String(e)})`; // prettier-ignore
  return left.length
    ? `${head}; the library change was undone except:${leftText(left)}`
    : `${head}; the library change was undone: nothing was changed`;
}

/** Whether a land list has an entry (a file land wrote, present or not: land reconciles it).
 * @param {LandedEntry[] | undefined} listed */
const hasListed = (listed) => (listed ?? []).length > 0;

/** The ids of a flow's internal sources. @param {string} issue */
const internalIds = (issue) => (/** @type {FlowState} */ f) =>
  new Set(
    landSources(f, issue)
      .filter((r) => r.audience === "internal")
      .map((r) => r.id),
  );

/**
 * The library tool's `land`: the stored client records of `issue` into its change folder.
 * @param {string} issue  canonical @param {LandDeps} deps
 * @returns {{ text: string, wrote?: string } | { refused: string }}  `wrote`: the folder changed
 */
export function landClient(issue, deps) {
  const tasks = deps.readTasks();
  const open = findOpenFlow(tasks, issue);
  if (!open) return { text: `issue ${issue} has no open flow: nothing written.` };
  const records = storedRecords(tasks, issue, "client") ?? [];
  if (!records.length && !hasListed(open.flow?.landed))
    return { text: `issue ${issue} has no stored client record (decision to keep or held record): nothing written.` }; // prettier-ignore
  const folders = foldersOf(issue, deps);
  const found = landTargets(issue, [], folders).targets;
  const dirs = found.map((t) => t.dir);
  if (!dirs.length) return { refused: noChangeDirRefusal(issue, deps) };
  const writeFlow = deps.writeFlow ?? storeWriter;
  if (!writeFlow) return { refused: "`land` has no task board to record what it wrote: nothing written" }; // prettier-ignore
  /** @type {string[]} */
  let refused = [];
  const pick = (/** @type {FlowState} */ f) => {
    const sources = landSources(f, issue).filter((r) => r.audience === "client");
    const t = landTargets(issue, sources, folders);
    refused = t.refused;
    return t.targets.map((x) => x.records);
  };
  const roots = dirs.map(clientLibraryRoot);
  const names = found.map((t) => t.name);
  const res = landOnFlow(writeFlow, issue, roots, pick, "landed", deps.check, internalIds(issue), names); // prettier-ignore
  if ("refused" in res) return res;
  const what = `stored records of issue ${issue}`;
  const lines = res.landed.map((l, i) => landedText(l, String(dirs[i]), what));
  if (refused.length) lines.push(`not landed:\n${refused.map((r) => `  ${r}`).join("\n")}`);
  const wrote = dirs.find((_, i) => {
    const l = /** @type {Landed} */ (res.landed[i]);
    return l.written.length + l.removed.length + l.indexed.length > 0;
  });
  return { text: lines.join("\n"), ...(wrote ? { wrote } : {}) };
}

/** How many of `records` are not under `root` as stored, and how many own files there land would
 * remove (`unlandedCount`'s rule, for one change folder). `internal`: the ids of the internal sources.
 * @param {string} root @param {string} issue @param {LandRecord[]} records @param {LandedEntry[]} listed
 * @param {Set<string>} internal */
function unlandedIn(root, issue, records, listed, internal) {
  const own = ownFiles(root, issue, listed);
  const here = new Set(records.map((r) => r.id));
  const withdrawn = [...own].filter(
    ([id, f]) => !f.earlier && !here.has(id) && (removable(f) || internal.has(id)),
  ).length;
  return (
    withdrawn +
    records.filter((r) => {
      const old = own.get(r.id);
      if (old === undefined) return true;
      if (amended(old)) return false;
      return !sameRecord(old.text, rendered(r, issue));
    }).length
  );
}

/**
 * How many stored client records of `issue` (decisions to keep and held records) are not in its
 * change folder as stored (missing or different); all of them when it has no change folder. 0
 * without an open flow. Rule: a listed file whose bytes differ from the hash its land wrote was
 * amended after land and counts as LANDED; a different file with no known hash counts as not landed.
 * Pending removals count too: each landed file whose record left the client sources (removed from
 * the design, re-marked internal) and that land would remove (`removable`) is one not landed; so is
 * one whose record is now internal, whatever its bytes (land refuses it: `nowInternalText`); so is
 * a listed entry, not a stored record, whose file is absent (land drops it and rebuilds its index).
 * With change folders in several repos (#198) each record is checked in its repo's folder
 * (`landTargets`) against its repo's land-list entries (`listedFor`); a record that lands nowhere (no
 * repo named, an unknown repo) counts as not landed.
 * @param {string} issue @param {LandDeps} deps @returns {number}
 */
export function unlandedCount(issue, deps) {
  const tasks = deps.readTasks();
  const records = storedRecords(tasks, issue, "client") ?? [];
  const listed = findOpenFlow(tasks, issue)?.flow?.landed ?? [];
  if (!records.length && !listed.length) return 0;
  const { targets, refused } = landTargets(issue, records, foldersOf(issue, deps));
  if (!targets.length) return records.length;
  const roots = targets.map((t) => clientLibraryRoot(t.dir));
  const stored = new Set(records.map((r) => r.id));
  const internal = new Set((storedRecords(tasks, issue, "internal") ?? []).map((r) => r.id));
  const absent = absentCount(listed, targets, roots, stored);
  const each = targets.map((t, i) => unlandedIn(String(roots[i]), issue, t.records, listedFor(listed, t.name), internal)); // prettier-ignore
  return refused.length + absent + each.reduce((a, b) => a + b, 0);
}

/**
 * At approval: the internal records of an approved `keep` into the project folder's internal part
 * (never a worktree); what it wrote is listed on the flow as \`landedInternal\` (its own list: the
 * place differs from the client land's). Never throws: a refusal or failure comes back as text.
 * @param {string} issue @param {import("../../../lib/types.js").DesignKeep[] | undefined} keep
 * @param {{ projectDir: string, check?: (root: string) => string[], writeFlow?: FlowWriter }} deps
 * @returns {string | null}  the result line, null when there is nothing to write or bring in line
 */
export function landInternal(
  issue,
  keep,
  { projectDir, check, writeFlow = storeWriter ?? undefined },
) {
  // prettier-ignore
  const no = (/** @type {string} */ why) => `Internal decisions to keep NOT written: ${why}`;
  try {
    const records = keepLandRecords(keep ?? [], issue).filter((r) => r.audience === "internal");
    const root = internalLibraryRoot(projectDir);
    if (!writeFlow) return no("no task board to record what it wrote");
    /** @param {FlowState} f */
    const pick = (f) =>
      !records.length && !hasListed(f.landedInternal)
        ? UNCHANGED
        : (internalLibraryRefusal(projectDir) ?? [records]);
    const res = landOnFlow(writeFlow, issue, [root], pick, "landedInternal", check);
    if ("refused" in res) return res.refused === UNCHANGED ? null : no(res.refused);
    return landedText(/** @type {Landed} */ (res.landed[0]), root);
  } catch (e) {
    return no(e instanceof Error ? e.message : String(e));
  }
}
