// A lesson's pack form (#147): one project record of kind `findings` or `decisions` turned into the
// text a domain pack's library would hold, or the one refusal that stops it. Pure preparation:
// reads the project's library and the pack library, writes nothing, runs no git.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseFrontmatter, setFrontmatterFields } from "../../../lib/frontmatter.js";
import { AUDIENCE_KEY, toRecord } from "../../../lib/records.js";
import { clientLibraryRoot, internalLibraryRoot } from "../library/project-library.js";
import { KEBAB, strictProblems } from "../library/record-ops.text.js";
import { businessTermsFor, denylistFor, scanText } from "./contamination.js";

/** Project kind → pack kind: a project decision is a pack verdict; a finding stays a finding. */
export const PACK_KIND = /** @type {Record<string, string>} */ ({
  findings: "findings",
  decisions: "verdicts",
});

/** @typedef {{ kind: string, slug: string, relPath: string, text: string, title: string,
 *   description: string, source: { file: string, audience: string, sha256: string } }} Lesson */
/** @typedef {{ ok: true, lesson: Lesson } | { ok: false, refusal: string }} Prepared */
/** The selected project's own names and business-rule lines. @typedef {{ denylist: string[], businessTerms: string[] }} ProjectTerms */

/** The sentence for a lesson name the pack already holds (here and after the fresh fetch). */
export const PACK_TAKEN =
  "a lesson with this name is already in the pack: change it there by a normal pull request.";

/** @param {string} projectDir @returns {ProjectTerms} */
export const projectTermsOf = (projectDir) => ({
  denylist: denylistFor(projectDir),
  businessTerms: businessTermsFor(projectDir),
});

/** Every contamination signal of `text` against the project's terms, as one line, or "".
 * @param {string} text @param {ProjectTerms} terms @param {boolean} [checkMapping] */
export function termHits(text, terms, checkMapping = false) {
  const hits = scanText(text, { checkMapping, ...terms });
  return hits.map((h) => `${h.signal} "${h.match}": ${h.hint}`).join("; ");
}

/** @param {string} refusal @returns {{ ok: false, refusal: string }} */
const refuse = (refusal) => ({ ok: false, refusal });

/** The refusal for a name that is not a lesson's, else null. @param {string} kind @param {string} slug @param {string} name */
function nameRefusal(kind, slug, name) {
  if (!kind || !slug || !KEBAB.test(kind) || !KEBAB.test(slug))
    return `\`${name}\` is not a record name: give it as <kind>/<slug> in kebab-case.`;
  if (kind === "business-rules")
    return `\`${name}\` is not promoted: a business rule belongs to one client; it is never a domain lesson.`;
  if (!(kind in PACK_KIND))
    return `\`${name}\` is not promoted: only a \`findings\` or \`decisions\` record can become a lesson.`;
  return null;
}

/** The one file of the record in the client or the internal library, or the refusal.
 * @param {string} projectDir @param {string} kind @param {string} slug
 * @returns {{ file: string } | { refusal: string }} */
function findRecord(projectDir, kind, slug) {
  const places = [clientLibraryRoot(projectDir), internalLibraryRoot(projectDir)].map((root) =>
    path.join(root, kind, `${slug}.md`),
  );
  const found = places.filter((f) => existsSync(f));
  if (found.length > 1)
    return {
      refusal: `\`${kind}/${slug}\` is in both libraries (${found.join(" and ")}): keep one, then promote it.`,
    };
  const [file] = found;
  if (!file)
    return {
      refusal: `\`${kind}/${slug}\` was not found: looked in ${places.join(" and ")}; give the name of a record that exists.`,
    };
  return { file };
}

/** The text without one frontmatter key's line; every other line as written. @param {string} text @param {string} key */
function withoutKey(text, key) {
  const close = text.startsWith("---\n") ? text.indexOf("\n---", 4) : -1;
  if (close === -1) return text;
  const lines = text
    .slice(4, close)
    .split("\n")
    .filter((l) => !l.startsWith(`${key}:`));
  return `---\n${lines.join("\n")}${text.slice(close)}`;
}

/** The refusal when the scan of the lesson's name or pack text finds any signal, else null.
 * @param {ProjectTerms} terms @param {string} slug @param {string} text @param {string} name */
function contaminationRefusal(terms, slug, text, name) {
  const named = termHits(slug, terms);
  if (named)
    return `\`${name}\` is not promoted: its name is not agnostic, rename the record and promote it again (${named}).`;
  const each = termHits(text, terms, true);
  if (!each) return null;
  return `\`${name}\` is not promoted: its text is not agnostic, change the record and promote it again (${each}).`;
}

/**
 * The pack form of one project record, or the refusal that stops it. `packLibraryDir` is the
 * domain pack's `plugin/library` folder the lesson would land in (only read, to refuse a taken name).
 * @param {{ projectDir: string, name: string, packLibraryDir: string }} args
 * @returns {Prepared}
 */
export function prepareLesson({ projectDir, name, packLibraryDir }) {
  const [kind = "", slug = "", ...more] = name.split("/");
  const bad = more.length
    ? `\`${name}\` is not a record name: give it as <kind>/<slug> in kebab-case.`
    : nameRefusal(kind, slug, name);
  if (bad) return refuse(bad);
  const where = findRecord(projectDir, kind, slug);
  if ("refusal" in where) return refuse(where.refusal);
  const source = readFileSync(where.file, "utf8");
  const record = toRecord(slug, kind, parseFrontmatter(source).data ?? {});
  if (record.status === "deprecated")
    return refuse(`\`${name}\` is deprecated: promote the record that replaced it.`);
  if (record.supersededBy || record.amends.length || record.supersedes.length)
    return refuse(
      `\`${name}\` links to other project records (superseded_by, amends or supersedes): a lesson must stand alone, so drop the links in the record and promote it again.`,
    );
  const packKind = PACK_KIND[kind] ?? kind;
  const relPath = `${packKind}/${slug}.md`;
  if (existsSync(path.join(packLibraryDir, relPath)))
    return refuse(`\`${relPath}\`: ${PACK_TAKEN}`);
  const text = withoutKey(setFrontmatterFields(source, { type: packKind }), AUDIENCE_KEY);
  const problems = strictProblems(relPath, text, packKind);
  if (problems.length)
    return refuse(
      `\`${name}\` is not promoted: its pack form fails the record check, fix the record and promote it again (${problems.join("; ")}).`,
    );
  const dirty = contaminationRefusal(projectTermsOf(projectDir), slug, text, name);
  if (dirty) return refuse(dirty);
  return {
    ok: true,
    lesson: {
      kind: packKind,
      slug,
      relPath,
      text,
      title: record.title,
      description: record.description,
      source: {
        file: where.file,
        audience: record.audience,
        sha256: createHash("sha256").update(source).digest("hex"),
      },
    },
  };
}
