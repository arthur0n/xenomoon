/**
 * The "decisions to keep" of a Design (#76): the few tech decisions that outlive the change and
 * become `decisions` records of the project library. Pure, like design-record.js (the flow hook
 * loads it): no file access, no config, no `process`. Refusals return `{ error }`. An entry is
 * checked with the record renderer land writes it with (library/record-ops.text.js).
 */

/** @typedef {import("../../../lib/types.js").DesignKeep} DesignKeep */
/** @typedef {{ id: string, kind: "decisions", slug: string, title: string, description: string,
 *   why: string, audience: "client" | "internal", repo?: string }} KeepRecord */

import { clean, fieldError, issueOf } from "../../../lib/issue-texts.js";
import { issueNamePart } from "../../../lib/branch-issue.js";
import { parseIssueRef } from "../../../lib/issue-ref.js";
import { renderRecord } from "../library/record-ops.text.js";

/** The `generated.by` of a record the land of `issue` wrote. @param {string | number} issue */
export const landBy = (issue) => `flow:issue-${issue}`;

/** The limits of the part: entries per Design, and each field's lines and characters. */
export const KEEP_LIMITS = Object.freeze({
  entries: 5,
  sentence: Object.freeze({ lines: 1, chars: 300 }),
  why: Object.freeze({ lines: 3, chars: 400 }),
  title: Object.freeze({ lines: 1, chars: 80 }),
  /** The slug part after `<issue>-` is cut to this many characters, at a hyphen when one is in reach. */
  slug: 60,
});
/** The audiences of a kept decision: `client` goes with the change, `internal` stays in the project. */
export const KEEP_AUDIENCES = Object.freeze(/** @type {const} */ (["client", "internal"]));

/**
 * The slug part of a text: lowercase ASCII letters and digits joined by single hyphens (accents
 * dropped, every other run of characters one hyphen), cut to KEEP_LIMITS.slug characters at the last
 * hyphen inside the cut (a hard cut when there is none). "" when no letter or digit is left.
 * @param {string} text @returns {string}
 */
export function slugPart(text) {
  const flat = text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (flat.length <= KEEP_LIMITS.slug) return flat;
  const cut = flat.slice(0, KEEP_LIMITS.slug + 1);
  const at = cut.lastIndexOf("-");
  return (at > 0 ? cut.slice(0, at) : cut.slice(0, KEEP_LIMITS.slug)).replace(/-+$/, "");
}

/** The slug part an entry is named by: its title when it has one, else its sentence.
 * @param {DesignKeep} k */
const nameOf = (k) => slugPart(k.title ?? k.sentence);

/**
 * Entry `n` of the part, checked: a sentence, a why, an audience, an optional title, each within
 * its limit and free of comment marks (ui/lib/issue-texts.js `fieldError`).
 * @param {unknown} raw @param {number} n @param {string} key the issue (recordError)
 * @returns {{ entry?: DesignKeep, error?: string }}
 */
function checkEntry(raw, n, key) {
  const e =
    /** @type {{ sentence?: unknown, why?: unknown, audience?: unknown, title?: unknown }} */ (
      raw && typeof raw === "object" ? raw : {}
    );
  const what = `decision to keep ${n}`;
  const sentence = clean(e.sentence);
  const why = clean(e.why);
  if (!sentence || !why)
    return {
      error: `${what} has no ${sentence ? "why" : "sentence"}: give it the decision in one sentence and why it outlives the change.`,
    };
  if (!KEEP_AUDIENCES.includes(/** @type {any} */ (e.audience)))
    return {
      error: `${what} has the audience ${JSON.stringify(e.audience ?? null)}: give "client" (the client may see it) or "internal".`,
    };
  const title = clean(e.title);
  const error =
    fieldError(
      `${what} sentence`,
      sentence,
      KEEP_LIMITS.sentence,
      "write it as one shorter sentence",
    ) ??
    fieldError(`${what} why`, why, KEEP_LIMITS.why) ??
    (title ? fieldError(`${what} title`, title, KEEP_LIMITS.title) : null);
  if (error) return { error };
  /** @type {DesignKeep} */
  const entry = { sentence, why, audience: /** @type {DesignKeep["audience"]} */ (e.audience) };
  if (title) entry.title = title;
  const repo = clean(/** @type {{ repo?: unknown }} */ (e).repo);
  if (repo) entry.repo = repo;
  const unwritable = recordError(entry, what, key);
  return unwritable ? { error: unwritable } : { entry };
}

/** Why `entry` gives no record: no name, or the record land will write for issue `key` would be
 * refused, checked now; else null. @param {DesignKeep} entry @param {string} what @param {string} key */
function recordError(entry, what, key) {
  if (!nameOf(entry))
    return `${what} gives no name for its record: its ${entry.title ? "title" : "sentence"} has no letter or digit a-z, 0-9. Give it a title in plain letters.`;
  const out = renderRecord(keepSpec(keepRecords([entry], key)[0]), landBy(key));
  return "refused" in out ? `${what} cannot be written as a record: ${out.refused}` : null;
}

/**
 * The "decisions to keep" of a Design input, checked: absent (or an empty list) is none; else a
 * list of at most KEEP_LIMITS.entries entries, each valid (`checkEntry`), no two giving the same
 * record id (both named in the refusal). Each record is checked with the real issue `issue` (a repo
 * key `x#12` names it), else with issue 1 (a number changes no problem).
 * @param {unknown} raw @param {string | number} [issue]
 * @returns {{ keep?: DesignKeep[], error?: string }}
 */
export function checkKeep(raw, issue) {
  const key = parseIssueRef(issue)?.key ?? "1";
  if (raw === undefined || raw === null) return { keep: [] };
  if (!Array.isArray(raw))
    return {
      error: `the decisions to keep are not a list: give a list of { sentence, why, audience, title? }, or leave it out.`,
    };
  if (raw.length > KEEP_LIMITS.entries)
    return {
      error: `the decisions to keep are ${raw.length}, over the limit of ${KEEP_LIMITS.entries}: keep only the decisions that outlive the change; nothing is cut.`,
    };
  /** @type {DesignKeep[]} */
  const keep = [];
  for (const [i, r] of raw.entries()) {
    const one = checkEntry(r, i + 1, key);
    if (!one.entry) return { error: one.error };
    const twin = keep.findIndex((k) => nameOf(k) === nameOf(/** @type {DesignKeep} */ (one.entry)));
    if (twin >= 0)
      return {
        error: `decisions to keep ${twin + 1} and ${i + 1} give the same record id "<issue>-${nameOf(one.entry)}": give one of them another title.`,
      };
    keep.push(one.entry);
  }
  return { keep };
}

/** A decision as a refusal or a reply names it: its title, else its sentence, quoted; an internal
 * one marked, since the issue shows internal decisions only as a count. @param {DesignKeep} k */
const shownName = (k) =>
  `"${k.title ?? k.sentence}"${k.audience === "internal" ? " (internal)" : ""}`;

/** @param {DesignKeep[]} list */
export const shownNames = (list) => list.map(shownName).join(", ");

/**
 * A re-design checked against the earlier decisions to keep (#235): those of the approved Design
 * when there is one (a rewrite after findings), else `earlierKeep` (saved by a return to Design).
 * Each earlier decision must be in the new `keep` (same name: title, else sentence, as `nameOf`) or
 * in `dropKeep`; an explicit `keep: []` removes them all. A `dropKeep` name that is no earlier
 * decision is refused. Returns the decisions removed on purpose, or why it is refused.
 * @param {import("../../../lib/types.js").FlowState} flow @param {unknown} rawKeep the `keep` as sent
 * @param {DesignKeep[]} keep the checked new list @param {unknown} dropKeep
 * @returns {{ removed: DesignKeep[] } | { error: string }}
 */
export function checkEarlierKeep(flow, rawKeep, keep, dropKeep) {
  const earlier = (flow.design ? flow.design.keep : flow.earlierKeep) ?? [];
  const where = flow.design
    ? "the approved Design"
    : "the Design approved before the return to Design";
  const drops = (Array.isArray(dropKeep) ? dropKeep : []).map(String);
  const names = new Set(earlier.map(nameOf));
  const unknown = drops.filter((d) => !names.has(slugPart(d)));
  if (unknown.length > 0)
    return {
      error: `dropKeep names ${unknown.map((d) => `"${d}"`).join(", ")}, not an earlier decision to keep. ${earlier.length ? `The earlier decisions, from ${where}: ${shownNames(earlier)}.` : "There is no earlier decision to keep."} Name each one by its title, or its sentence when it has no title.`,
    };
  const kept = new Set(keep.map(nameOf));
  const gone = earlier.filter((k) => !kept.has(nameOf(k)));
  const dropped = new Set(drops.map(slugPart));
  const all = Array.isArray(rawKeep) && rawKeep.length === 0;
  const missing = all ? [] : gone.filter((k) => !dropped.has(nameOf(k)));
  if (missing.length > 0)
    return {
      error: `earlier decisions to keep are missing from keep: ${shownNames(missing)}, from ${where}. Give each one in keep again (the same title, or the same sentence when it has no title), or name it in dropKeep to remove it on purpose; keep: [] removes them all.`,
    };
  return { removed: gone };
}

/**
 * The records a checked `keep` list becomes for issue `issue`: slug `<issue>-<slug part>`, id
 * `decisions/<slug>` (the `kind/slug` reference of the library tool), the title (else the
 * sentence), the sentence as the description. The same sentence (or title) gives the same id on
 * every approval. A repo key `x#12` (#265) gives the slug `x-12-<slug part>`, as its branch is
 * named (`issueNamePart`: `api_v2#12` → `api-v2-12-…`, kebab as the library wants). A bad issue number throws, as `issueOf` does.
 * @param {DesignKeep[]} keep @param {number | string} issue @returns {KeepRecord[]}
 */
export function keepRecords(keep, issue) {
  const keyed = parseIssueRef(issue);
  const n = keyed?.repo ? issueNamePart(keyed.key) : issueOf("keepRecords", issue);
  return keep.map((k) => {
    const slug = `${n}-${nameOf(k)}`;
    return {
      id: `decisions/${slug}`,
      kind: /** @type {const} */ ("decisions"),
      slug,
      title: k.title ?? k.sentence,
      description: k.sentence,
      why: k.why,
      audience: k.audience,
      ...(k.repo ? { repo: k.repo } : {}),
    };
  });
}

/**
 * What the record of a kept decision holds, as the record renderer takes it: stable, the sentence
 * as its description and decision line, the why as its `## Why`.
 * @param {KeepRecord | undefined} k @returns {import("../library/record-ops.text.js").NewRecord}
 */
export function keepSpec(k) {
  const r = /** @type {KeepRecord} */ (k);
  return {
    kind: r.kind,
    slug: r.slug,
    title: r.title,
    description: r.description,
    audience: r.audience,
    status: "stable",
    sections: { why: r.why },
  };
}
