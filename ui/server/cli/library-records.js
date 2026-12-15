// Records CLI — the mechanical half of the library-record-* skills (#25–#27, #73). The agent
// writes the words; this writes the frontmatter, the kind log and the kind index so they stay exact.
//   node ui/server/cli/library-records.js new <kind> <slug> --description "<verdict>"
//        [--title "<title>"] [--tags a,b] [--status draft|stable|deprecated] [--by <who>] [--audience internal|client]
//        [--why "<text>"] [--context "<text>"] [--rejected "<text>"] [--consequences "<text>"]
//        (each also --why-file <path> etc., for a multi-line text)
//        [--held-by "structure" | "check: <name>" | "text: <reason>"]   (#199)
//   node ui/server/cli/library-records.js search [--tag t] [--status s] [--kind k] [--text word]
//        [--held-by structure|check|text]
//   node ui/server/cli/library-records.js amend <kind/slug> --note "<change>" [--via <kind/slug>]
//        (--rejected "<text>" | --consequences "<text>" | --keep-sections)
//   node ui/server/cli/library-records.js supersede <kind/old> <kind/new> [--note "<change>"]
//        (--rejected "<text>" | --consequences "<text>" | --keep-sections)
//   node ui/server/cli/library-records.js check
//   node ui/server/cli/library-records.js migrate [root...]   (legacy records → the #73 standard)
//   node ui/server/cli/library-records.js migrate --v03 [--dry-run] [root...]   (OKF v0.2 → v0.3, #76)
// Every command takes --root, the ONE place records are written (default plugin/library; a project
// passes <project>/.claude/library). Or `--project <dir> --audience client|internal` (never with --root;
// the audience is required by new/amend/supersede): the project's library exactly as the session tool
// writes it (project-write.js): kinds business-rules|decisions|findings, `new` needs --why, internal is
// refused where git would deliver it, client goes to <dir>/docs/library or that of `--change <dir>` (a
// worktree), the root strict-checked after the write and undone when it added a problem. `search` also reads the project's domain library, read-only:
// --domain-root, default env XENOMOON_DOMAIN_LIBRARY (config.js exports it to the session as
// domains/<name>/plugin/library); "" reads none. Each hit names the root it came from. A command
// that would write a domain record (or --root set to the domain library) is refused, exit 1: domain
// records are changed in the framework repo, never from an install (#146).
// amend/supersede log the note to <root>/<kind>/log.md (never the body) and refuse any record that
// would fail the strict field + body check, so a legacy record must be migrated first.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { RECORD_STATUSES, RESERVED } from "../../lib/records.js";
import { REPO, checkRoots, defaultRoots } from "../features/library/library-io.js";
import { frameworkPluginDir } from "../core/project-domain.js";
import { migrateRecord } from "../features/library/library-migrate.js";
import {
  HELD_BY_CLASSES,
  RecordRefusal,
  amendRecord,
  createRecord,
  guardWriteRoot,
  reindex,
  searchRecords,
  shown,
  strictProblems,
  supersedeRecord,
} from "../features/library/record-ops.js";
import { clientLibraryRoot, internalLibraryRoot } from "../features/library/project-library.js";
import {
  checkedWrite,
  newContentRefusal,
  placeRecord,
  refsKindRefusal,
} from "../features/library/project-write.js";
import { runMigrateV03 } from "./library-records.v03.js";

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    root: { type: "string" },
    "domain-root": { type: "string" },
    title: { type: "string" },
    description: { type: "string" },
    tags: { type: "string" },
    status: { type: "string" },
    tag: { type: "string" },
    kind: { type: "string" },
    text: { type: "string" },
    note: { type: "string" },
    by: { type: "string" },
    via: { type: "string" },
    rejected: { type: "string" },
    consequences: { type: "string" },
    "keep-sections": { type: "boolean" },
    audience: { type: "string" },
    v03: { type: "boolean" },
    project: { type: "string" },
    change: { type: "string" },
    why: { type: "string" },
    "why-file": { type: "string" },
    context: { type: "string" },
    "context-file": { type: "string" },
    "rejected-file": { type: "string" },
    "consequences-file": { type: "string" },
    "dry-run": { type: "boolean" },
    "held-by": { type: "string" },
  },
});
const root = path.resolve(opt.root ?? path.join(frameworkPluginDir(REPO), "library"));
const domainOpt = opt["domain-root"] ?? process.env.XENOMOON_DOMAIN_LIBRARY ?? "";
/** The domain library read beside --root, or null. Read-only: nothing here writes to it. */
const domainRoot = domainOpt ? path.resolve(domainOpt) : null;
/** @param {string | undefined} s */
const csv = (s) =>
  s
    ? s
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean)
    : [];

/** @param {string} msg @returns {never} */
function fail(msg) {
  console.error(`✗ ${msg}`);
  process.exit(1);
}

if (opt.project !== undefined && opt.root !== undefined)
  fail("--project and --root each name the library: give one of them");
if (opt.change !== undefined && opt.project === undefined) fail("--change goes with --project");
/** The project folder of `--project`, or null; its change folder (`--change`, else itself). */
const projectDir = opt.project === undefined ? null : path.resolve(opt.project);
const changeDir = projectDir && path.resolve(opt.change ?? projectDir);

/**
 * The text of `--<name>`, or of the file `--<name>-file` names; undefined when neither is given.
 * @param {"why" | "context" | "rejected" | "consequences"} name
 */
function textOpt(name) {
  const v = opt[name];
  const f = opt[`${name}-file`];
  if (f === undefined) return v;
  if (v !== undefined) fail(`give --${name} or --${name}-file, not both`);
  if (!existsSync(f)) fail(`--${name}-file ${f} does not exist`);
  return readFileSync(f, "utf8");
}
/** The record content flags: new's sections; amend/supersede take rejected and consequences. */
const body = {
  why: textOpt("why"),
  context: textOpt("context"),
  rejected: textOpt("rejected"),
  consequences: textOpt("consequences"),
};

/** A library root to be written: refused when it is the domain library. @param {string} base */
const guardRoot = (base) => {
  guardWriteRoot(base, domainRoot);
};
/** The library the operations write, and the domain library they refuse to write. */
const lib = { root, domainRoot };
/** Print the warnings an operation returned. @param {string[]} warnings */
const warn = (warnings) => {
  for (const p of warnings) console.warn(`⚠ ${p}`);
};
/** The --rejected / --consequences / --keep-sections options of amend and supersede. */
const sections = () => ({
  rejected: body.rejected,
  consequences: body.consequences,
  keepSections: opt["keep-sections"],
});

/** Print a write's warnings, then its line. @param {{ warnings: string[], line: string }} r */
function said(r) {
  warn(r.warnings);
  console.log(r.line);
}

/**
 * Run one write on the library: --root's as it is, or with --project the project's root the
 * audience picks, refused as the session tool refuses and undone when it adds a problem.
 * @param {() => string | null} refusal  the project-side refusal of the input, or null
 * @param {(l: { root: string, domainRoot: string | null }) => { warnings: string[], line: string }} run
 *   the write; its warnings and its success line are printed once it stands
 */
function write(refusal, run) {
  if (!projectDir || !changeDir) {
    said(run(lib));
    return;
  }
  const at = placeRecord(opt.audience, { projectDir, changeDir }, "no change folder");
  if (typeof at === "string") fail(at);
  const bad = refusal();
  if (bad) fail(bad);
  const done = checkedWrite(at.root, () => run({ root: at.root, domainRoot: null }));
  if ("refused" in done) fail(done.refused);
  else said(done.wrote);
}

/** `new <kind> <slug>` — write one record in the OKF v0.3 shape (a skeleton without --why etc.). */
function cmdNew() {
  const [kind, slug] = positionals.slice(1);
  if (!kind || !slug || !opt.description) fail("usage: new <kind> <slug> --description <verdict>");
  const rec = {
    kind,
    slug,
    description: opt.description,
    title: opt.title,
    tags: csv(opt.tags),
    status: opt.status,
    by: opt.by,
    audience: opt.audience,
    heldBy: opt["held-by"],
    sections: body,
  };
  write(
    () => newContentRefusal({ kind, why: body.why, status: opt.status }),
    (l) => {
      const { file, warnings } = createRecord(l, rec);
      return { warnings, line: `wrote ${shown(file)} (index regenerated)` };
    },
  );
}

/**
 * `search` — filter records by tag / status / kind / text over --root and the domain library;
 * meaning is the agent reading the lines. Each line starts with `[<root>]`, the library it is in.
 */
function cmdSearch() {
  if (opt.status !== undefined && !RECORD_STATUSES.includes(/** @type {any} */ (opt.status)))
    fail(`unknown status \`${opt.status}\` (allowed: ${RECORD_STATUSES.join("|")})`);
  const heldBy = opt["held-by"];
  if (heldBy !== undefined && !HELD_BY_CLASSES.includes(heldBy))
    fail(`unknown --held-by \`${heldBy}\` (allowed: ${HELD_BY_CLASSES.join("|")})`);
  let hits = 0;
  // --project reads what the session tool's search reads: the client part, the internal part.
  const own =
    projectDir && changeDir
      ? [clientLibraryRoot(changeDir), internalLibraryRoot(projectDir)]
      : [root];
  const roots = domainRoot && !own.includes(domainRoot) ? [...own, domainRoot] : own;
  for (const base of roots) hits += searchRoot(base);
  if (!hits) console.log("no records match");
}

/** Print the hits of one library root; returns their count. @param {string} base */
function searchRoot(base) {
  const hits = searchRecords(base, { ...opt, heldBy: opt["held-by"] });
  for (const { kind, record: r } of hits) {
    const tags = r.tags.length ? ` [${r.tags.join(", ")}]` : "";
    console.log(`[${shown(base)}] ${kind}/${r.slug} (${r.status})${tags} — ${r.description}`);
  }
  return hits.length;
}

/** `supersede <old> <new>` — see supersedeRecord. */
function cmdSupersede() {
  const op = { oldRef: positionals[1] ?? "", newRef: positionals[2] ?? "", note: opt.note };
  write(
    () => refsKindRefusal([op.oldRef, op.newRef]),
    (l) => {
      const r = supersedeRecord(l, { ...op, ...sections() });
      return {
        warnings: r.warnings,
        line: `${r.old} superseded by ${r.next} (logged, indexes regenerated)`,
      };
    },
  );
}

/** `amend <target> --note "<what changed>" [--via <kind/slug>]` — see amendRecord. */
function cmdAmend() {
  if (opt.by) fail("amend takes --via <kind/slug> for the carrying record (--by is new's author)");
  const op = { ref: positionals[1] ?? "", note: opt.note, via: opt.via };
  write(
    () => refsKindRefusal([op.ref, op.via]),
    (l) => {
      const r = amendRecord(l, { ...op, ...sections() });
      return { warnings: r.warnings, line: `${r.target} amended (logged, index regenerated)` };
    },
  );
}

/** `check` — the library gate for --root (field shapes, index drift). */
function cmdCheck() {
  const { errors, indexes, records } = checkRoots([root], false);
  for (const e of errors) console.error(`✗ ${e}`);
  if (errors.length) process.exit(1);
  console.log(`ok  ${records} records, ${indexes} kind indexes in sync`);
}

/**
 * `migrate [root...]` — every record under each root (positionals, else --root, else the default
 * roots) to OKF v0.3 (migrateLibraryV03) and the #73 standard; writes changed files, reindexes every
 * folder holding a record, strict-checks every record and exits 1 when any problem remains.
 */
function cmdMigrate() {
  const roots =
    positionals.length > 1
      ? positionals.slice(1).map((r) => path.resolve(r))
      : opt.root
        ? [root]
        : defaultRoots();
  if (opt["dry-run"] && !opt.v03) fail("--dry-run goes with migrate --v03");
  for (const base of roots) guardRoot(base);
  if (opt.v03) process.exit(runMigrateV03(roots, { dryRun: Boolean(opt["dry-run"]), shown }));
  // The v0.3 library pass first: only it turns `supersedes` into `superseded_by` on the old
  // record, so the #73 pass then strict-checks records that carry no v0.2 key (#76).
  const v03 = runMigrateV03(roots.filter(existsSync), { dryRun: false, shown });
  migrateLegacy(roots);
  if (v03) process.exit(1);
}

/** The #73 transform over each root (see cmdMigrate). @param {string[]} roots */
function migrateLegacy(roots) {
  /** @type {string[]} */
  const problems = [];
  let changed = 0;
  let total = 0;
  let folders = 0;
  for (const base of roots) {
    if (!existsSync(base)) continue;
    for (const e of readdirSync(base, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      const dir = path.join(base, e.name);
      const files = readdirSync(dir)
        .filter((f) => f.endsWith(".md") && !RESERVED.has(f))
        .sort();
      for (const f of files) {
        const file = path.join(dir, f);
        const text = readFileSync(file, "utf8");
        const out = migrateRecord({
          text,
          folder: e.name,
          slug: f.slice(0, -3),
          mtime: statSync(file).mtime,
        });
        total += 1;
        // Output that fails strict is never written: the file stays as it was, the run exits 1.
        const bad = strictProblems("", out.text, e.name).map((p) => p.slice(2));
        if (bad.length) problems.push(`${shown(file)}: ${bad.join("; ")}`);
        else if (out.changed) {
          writeFileSync(file, out.text);
          changed += 1;
          console.log(`wrote ${shown(file)}`);
        }
      }
      if (files.length) {
        folders += 1;
        warn(reindex(base, e.name));
      }
    }
  }
  for (const p of problems) console.error(`✗ ${p}`);
  console.log(`migrated ${changed} of ${total} records in ${folders} folders`);
  if (problems.length) process.exit(1);
}

/** @type {Record<string, () => void>} */
const COMMANDS = {
  new: cmdNew,
  search: cmdSearch,
  supersede: cmdSupersede,
  amend: cmdAmend,
  check: cmdCheck,
  migrate: cmdMigrate,
};
const run = COMMANDS[positionals[0] ?? ""];
if (!run) fail(`commands: ${Object.keys(COMMANDS).join(", ")}`);
try {
  run();
} catch (e) {
  // A refusal prints as before (✗ <message>, exit 1); any other error stays a crash.
  if (e instanceof RecordRefusal) fail(e.message);
  throw e;
}
