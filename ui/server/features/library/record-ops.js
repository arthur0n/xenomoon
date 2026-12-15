// Record operations (#76): new, amend, supersede, reindex, the kind log and the domain write
// guard, shared by the records CLI and the `library` session tool. They print nothing and never
// exit: a refusal throws a RecordRefusal (nothing written), warnings come back in the result.
// Every check runs on the prospective text before the first write, so a refused call leaves the
// library as it was.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseFrontmatter, setFrontmatterFields } from "../../../lib/frontmatter.js";
import { AMENDS_KEY, SUPERSEDED_BY_KEY, pathKey, refKey } from "../../../lib/records.js";
import { REPO, readLibrary, syncIndex } from "./library-io.js";
import { prospectiveLinkProblems, roundTripProblems } from "./library-write-check.js";
import { KEBAB, problemsText, renderRecord, strictProblems } from "./record-ops.text.js";
import { RecordRefusal, refuseUnsafe, safeWrite } from "./safe-path.js";

export { RecordRefusal, strictProblems };

/** @typedef {{ root: string, domainRoot: string | null }} Lib  the written root + the read-only domain library */
/** @typedef {{ rejected?: string, consequences?: string, keepSections?: boolean }} Sections */

/** @param {string} msg @returns {never} */
function fail(msg) {
  throw new RecordRefusal(msg);
}

/** Repo-relative when inside the framework, absolute otherwise. @param {string} f */
export const shown = (f) => (f.startsWith(REPO) ? path.relative(REPO, f) : f);
const today = () => new Date().toISOString().slice(0, 10);

/**
 * Refuse (nothing written) a write that would land in the domain library.
 * @param {string} target the record or library root that would be written
 * @returns {never}
 */
function refuseDomainWrite(target) {
  const name = /domains\/([^/]+)\/plugin\/library/.exec(target)?.[1] ?? "<name>";
  return fail(
    `${shown(target)} is in the domain library, which an install reads and never writes — ` +
      `nothing written. Change a domain record in the framework repo: edit ` +
      `domains/${name}/plugin/library/ there (or run this CLI there, outside a session, with ` +
      `--root domains/${name}/plugin/library), then commit and push it.`,
  );
}

/**
 * Refuse when `base`, a library about to be written, is the domain library.
 * @param {string} base @param {string | null} domainRoot
 */
export function guardWriteRoot(base, domainRoot) {
  if (domainRoot && path.resolve(base) === domainRoot) refuseDomainWrite(base);
}

/**
 * Regenerate the index of one kind (creating it when missing); returns the kind's problems.
 * @param {string} base  the library root @param {string} kind
 * @returns {string[]}
 */
export function reindex(base, kind) {
  const kd = readLibrary(base).find((k) => k.kind === kind);
  if (!kd) return [];
  const index = path.join(kd.dir, "index.md");
  refuseUnsafe(base, index);
  if (!kd.hasIndex) {
    safeWrite(
      base,
      index,
      `# ${kind} — index\n\nOne line per record, sorted by filename: \`- [<title>](<slug>.md) — <description>\`\n`,
    );
    kd.hasIndex = true;
  }
  syncIndex(kd, true);
  return kd.problems;
}

/** `generated.by`: `by`, else `human:<git user.name>`, else `human:unknown`. @param {string} [by] */
function author(by) {
  if (by) return by;
  try {
    const name = execFileSync("git", ["config", "user.name"], { encoding: "utf8", stdio: "pipe" });
    if (name.trim()) return `human:${name.trim()}`;
  } catch {
    // no git, or no user.name configured
  }
  return "human:unknown";
}

/** Refuse (nothing written) when any problem is listed. @param {string} what @param {string[]} problems */
function refuseOn(what, problems) {
  const why = problemsText(what, problems);
  if (why) fail(why);
}

/** @typedef {import("./record-ops.text.js").Body} Body */

/** Write every `{ file, text }` under `root`, each target checked (refuseUnsafe) before the first.
 * @param {string} root @param {{ file: string, text: string }[]} writes */
function writeAll(root, writes) {
  for (const w of writes) refuseUnsafe(root, w.file);
  for (const w of writes) safeWrite(root, w.file, w.text);
}

/** The header key naming what holds a record's rule (#199): a structure, a check, or text only. */
export const HELD_BY_KEY = "x-xenomoon-held-by";
/** The classes of `x-xenomoon-held-by`, each the word its value starts with. */
export const HELD_BY_CLASSES = ["structure", "check", "text"];
const HELD_BY_FORM = /^(?:structure|check: \S.*|text: \S.*)$/;

/** The class (`structure`, `check`, `text`) of a held-by value, or null when it has none of the
 * three forms `structure`, `check: <name>`, `text: <reason>`. @param {unknown} v */
export function heldByClass(v) {
  if (typeof v !== "string" || !HELD_BY_FORM.test(v)) return null;
  return v === "structure" ? "structure" : v.slice(0, v.indexOf(":"));
}

/** The record text with `x-xenomoon-held-by` set, refused when the value has none of the three
 * forms or does not read back. @param {string} text @param {string} value @param {string} label */
function withHeldBy(text, value, label) {
  if (!heldByClass(value))
    fail(
      `new ${label}: --held-by \`${value}\` must be \`structure\`, \`check: <name>\` or ` +
        "`text: <reason>` — nothing written",
    );
  const patch = { [HELD_BY_KEY]: value };
  const next = setFrontmatterFields(text, patch);
  refuseOn(`new ${label}`, roundTripProblems(next, patch));
  return next;
}

/**
 * Write one record in the OKF v0.3 shape and regenerate its kind index. Without `sections` the
 * body is the skeleton (empty Why, Rejected, Consequences); with them the record is complete.
 * `heldBy` writes `x-xenomoon-held-by`; a value outside its three forms is refused.
 * @param {Lib} lib
 * @param {{ kind: string, slug: string, description: string, title?: string, tags?: string[],
 *   status?: string, by?: string, audience?: string, heldBy?: string, sections?: Body }} rec
 * @returns {{ file: string, warnings: string[] }}
 */
export function createRecord({ root, domainRoot }, rec) {
  const out = renderRecord(rec, author(rec.by));
  if ("refused" in out) fail(out.refused);
  const label = `${rec.kind}/${rec.slug}`;
  const text = rec.heldBy === undefined ? out.text : withHeldBy(out.text, rec.heldBy, label);
  guardWriteRoot(root, domainRoot);
  const file = path.join(root, rec.kind, `${rec.slug}.md`);
  if (existsSync(file)) fail(`${shown(file)} exists — amend or supersede it instead`);
  safeWrite(root, file, text);
  return { file, warnings: reindex(root, rec.kind) };
}

/**
 * Resolve a `kind/slug` argument to its file, frontmatter and kind.
 * @param {Lib} lib @param {string | undefined} ref
 */
function load({ root, domainRoot }, ref) {
  const parts = (ref ?? "").replace(/\.md$/, "").split("/");
  const [kind, slug] = parts;
  if (parts.length !== 2 || !kind || !slug || !KEBAB.test(kind) || !KEBAB.test(slug))
    fail(`\`${ref ?? ""}\` must be kind/slug in kebab-case`);
  guardWriteRoot(root, domainRoot);
  const file = path.join(root, kind, `${slug}.md`);
  const inDomain = domainRoot ? path.join(domainRoot, kind, `${slug}.md`) : null;
  // load() serves only amend/supersede, which write what they load: a domain record is refused.
  if (!existsSync(file) && inDomain && existsSync(inDomain)) refuseDomainWrite(inDomain);
  if (!existsSync(file)) fail(`${shown(file)} does not exist`);
  const text = readFileSync(file, "utf8");
  const data = parseFrontmatter(text).data ?? {};
  /** @param {string} key */
  const listOf = (key) => {
    const v = data[key];
    return Array.isArray(v) ? v : typeof v === "string" && v ? [v] : [];
  };
  return { kind, slug, file, text, listOf };
}

/** The challenge: a change must say what it rejected and what follows, or confirm neither moved. @param {Sections} s */
function challenge(s) {
  if (s.rejected === undefined && s.consequences === undefined && !s.keepSections)
    fail(
      "a change must say what was rejected and what follows: pass --rejected <text>, " +
        "--consequences <text>, or --keep-sections to confirm those sections stay as they are",
    );
}

/**
 * Append `line` as the last line of `heading` in a body. A missing `## Rejected` is created
 * before `## Consequences` (or at the end); a missing `## Consequences` at the end.
 * @param {string} body @param {string} heading @param {string} line
 */
function appendToSection(body, heading, line) {
  const lines = body.split("\n");
  const at = lines.indexOf(heading);
  if (at === -1) {
    const before = heading === "## Rejected" ? lines.indexOf("## Consequences") : -1;
    if (before !== -1) {
      lines.splice(before, 0, heading, "", line, "");
      return lines.join("\n");
    }
    return `${body.trimEnd()}\n\n${heading}\n\n${line}\n`;
  }
  let end = lines.findIndex((l, i) => i > at && l.startsWith("## "));
  if (end === -1) end = lines.length;
  let last = end - 1;
  while (last > at && !lines[last]?.trim()) last -= 1;
  if (last === at) lines.splice(at + 1, 0, "", line);
  else lines.splice(last + 1, 0, line);
  return lines.join("\n");
}

/** Apply `rejected` / `consequences` to one record's full text. @param {string} text @param {Sections} s */
function withSections(text, s) {
  const { body } = parseFrontmatter(text);
  let next = body;
  if (s.rejected !== undefined) next = appendToSection(next, "## Rejected", `- ${s.rejected}`);
  if (s.consequences !== undefined)
    next = appendToSection(next, "## Consequences", `- ${s.consequences}`);
  return text.slice(0, text.length - body.length) + next;
}

/**
 * The kind's log.md with one `- **Update** <slug> — <note>` line under today's `## YYYY-MM-DD`
 * (sections newest first; today's created right after the H1 when absent). Writes nothing.
 * @param {string} root @param {string} kind @param {string} slug @param {string} note
 * @returns {{ file: string, text: string }}
 */
export function logged(root, kind, slug, note) {
  const file = path.join(root, kind, "log.md");
  const entry = `- **Update** ${slug} — ${note}`;
  const day = `## ${today()}`;
  if (!existsSync(file)) return { file, text: `# ${kind} — log\n\n${day}\n\n${entry}\n` };
  const lines = readFileSync(file, "utf8").split("\n");
  const at = lines.indexOf(day);
  if (at === -1) {
    const h1 = lines.findIndex((l) => l.startsWith("# "));
    lines.splice(h1 + 1, 0, "", day, "", entry);
    return { file, text: lines.join("\n") };
  }
  let end = lines.findIndex((l, i) => i > at && l.startsWith("## "));
  if (end === -1) end = lines.length;
  let last = end - 1;
  while (last > at && !lines[last]?.trim()) last -= 1;
  lines.splice(last + 1, 0, entry);
  return { file, text: lines.join("\n") };
}

/**
 * The patch that makes `via` carry an amendment of `ref` (own key, §4.1), or null when `via`
 * already names it. A `via` still carrying the v0.2 `amends` key is refused by the strict check.
 * @param {(key: string) => string[]} listOf  the carrying record's list reader
 * @param {string} ref  the target, bare slug (same kind) or `kind/slug`
 */
export function amendsPatch(listOf, ref) {
  const own = listOf(AMENDS_KEY);
  if (own.includes(ref)) return null;
  return { [AMENDS_KEY]: [...own, ref] };
}

/**
 * The old record's patch when `nextKey` replaces it: deprecated, `superseded_by` the root path
 * of the replacement (§5.4, §6). A record already replaced by another record is a problem.
 * @param {string} oldText @param {string} oldKind @param {string} nextKey  `kind/slug`
 * @returns {{ patch: Record<string, string>, problems: string[] }}
 */
export function supersedePatch(oldText, oldKind, nextKey) {
  const data = parseFrontmatter(oldText).data ?? {};
  const have = data[SUPERSEDED_BY_KEY];
  const problems =
    typeof have === "string" && have && pathKey(have, oldKind) !== refKey(nextKey, oldKind)
      ? [`already ${SUPERSEDED_BY_KEY} \`${have}\`: exactly one record replaces a record`]
      : [];
  return { patch: { status: "deprecated", [SUPERSEDED_BY_KEY]: `/${nextKey}.md` }, problems };
}

/**
 * Old → deprecated with `superseded_by: /<kind>/<new>.md` (OKF v0.3), the challenge applied to
 * the NEW record (no link key on it), the note logged in the old kind.
 * @param {Lib} lib @param {{ oldRef: string, newRef: string, note?: string } & Sections} op
 * @returns {{ old: string, next: string, warnings: string[] }}  `kind/slug` of each
 */
export function supersedeRecord(lib, op) {
  const { root } = lib;
  challenge(op);
  const old = load(lib, op.oldRef);
  const next = load(lib, op.newRef);
  const { patch: oldPatch, problems } = supersedePatch(
    old.text,
    old.kind,
    `${next.kind}/${next.slug}`,
  );
  const oldText = setFrontmatterFields(old.text, oldPatch);
  const nextText = withSections(next.text, op);
  const writes = [
    { file: old.file, text: oldText },
    { file: next.file, text: nextText },
  ];
  refuseOn(`supersede ${old.kind}/${old.slug}`, [
    ...problems.map((p) => `${old.kind}/${old.slug}: ${p}`),
    ...roundTripProblems(oldText, oldPatch),
    ...strictProblems(`${old.kind}/${old.slug}`, oldText, old.kind),
    ...strictProblems(`${next.kind}/${next.slug}`, nextText, next.kind),
    ...prospectiveLinkProblems(root, writes),
  ]);
  const log = logged(
    root,
    old.kind,
    old.slug,
    op.note ?? `superseded by ${next.kind}/${next.slug}`,
  );
  writeAll(root, [...writes, log]);
  const warnings = reindex(root, old.kind);
  if (next.kind !== old.kind) warnings.push(...reindex(root, next.kind));
  return { old: `${old.kind}/${old.slug}`, next: `${next.kind}/${next.slug}`, warnings };
}

/**
 * ONE record keeps living: its status stays, the note goes to the kind's log.md,
 * `rejected`/`consequences` extend its body. `via` names a record that carries the amendment;
 * it gets `x-xenomoon-amends: [target]`.
 * @param {Lib} lib @param {{ ref: string, note?: string, via?: string } & Sections} op
 * @returns {{ target: string, warnings: string[] }}  `kind/slug` of the amended record
 */
export function amendRecord(lib, op) {
  const { root } = lib;
  const t = load(lib, op.ref);
  if (!op.note) fail("usage: amend <kind/slug> --note <what changed> [--via <kind/slug>]");
  challenge(op);
  const targetText = withSections(t.text, op);
  /** @type {{ file: string, text: string }[]} */
  const writes = [{ file: t.file, text: targetText }];
  const problems = strictProblems(`${t.kind}/${t.slug}`, targetText, t.kind);
  let viaKind = t.kind;
  if (op.via) {
    const via = load(lib, op.via);
    viaKind = via.kind;
    const ref = via.kind === t.kind ? t.slug : `${t.kind}/${t.slug}`;
    const patch = amendsPatch(via.listOf, ref);
    // An already-present link leaves the text as is (a wrapped list is never half-rewritten).
    const viaText = patch ? setFrontmatterFields(via.text, patch) : via.text;
    if (patch) problems.push(...roundTripProblems(viaText, patch));
    problems.push(...strictProblems(`${via.kind}/${via.slug}`, viaText, via.kind));
    writes.push({ file: via.file, text: viaText });
    problems.push(...prospectiveLinkProblems(root, writes));
  }
  refuseOn(`amend ${t.kind}/${t.slug}`, problems);
  writes.push(logged(root, t.kind, t.slug, op.note));
  writeAll(root, writes);
  const warnings = viaKind !== t.kind ? reindex(root, viaKind) : [];
  warnings.push(...reindex(root, t.kind));
  return { target: `${t.kind}/${t.slug}`, warnings };
}

/** The held-by class of the record `<dir>/<slug>.md`, or null (no key, or none of the three
 * forms). @param {string} dir @param {string} slug */
function recordHeldBy(dir, slug) {
  const data = parseFrontmatter(readFileSync(path.join(dir, `${slug}.md`), "utf8")).data ?? {};
  return heldByClass(data[HELD_BY_KEY]);
}

/**
 * The records of one library root that pass every filter given (the records CLI's `search` and
 * the `library` tool's). `text` matches slug, title, description, tags and links, any case; a
 * missing root has none. `heldBy` (a class of HELD_BY_CLASSES) keeps the records whose
 * `x-xenomoon-held-by` has that class; a record without the key is in none.
 * @param {string} base
 * @param {{ kind?: string, tag?: string, status?: string, text?: string, heldBy?: string }} [filter]
 * @returns {{ kind: string, record: import("../../../lib/records.js").LibRecord }[]}
 */
export function searchRecords(base, { kind, tag, status, text, heldBy } = {}) {
  const needle = text?.toLowerCase();
  const hits = [];
  for (const kd of readLibrary(base)) {
    if (kind && kd.kind !== kind) continue;
    for (const r of kd.records) {
      if (tag && !r.tags.includes(tag)) continue;
      // r.status is the normalised OKF word (draft|stable|deprecated).
      if (status && r.status !== status) continue;
      if (heldBy && recordHeldBy(kd.dir, r.slug) !== heldBy) continue;
      const hay = [r.slug, r.title, r.description, ...r.tags, ...r.supersedes, ...r.amends]
        .join(" ")
        .toLowerCase();
      if (needle && !hay.includes(needle)) continue;
      hits.push({ kind: kd.kind, record: r });
    }
  }
  return hits;
}
