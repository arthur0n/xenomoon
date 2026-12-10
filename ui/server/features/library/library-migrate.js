// Legacy library record → the #73 standard (migrateRecord: a pure text transform; the records CLI
// `migrate` reads, calls it, writes), and a whole library root OKF v0.2 → v0.3 (migrateLibraryV03,
// #76: reads and writes the files, all or nothing). Both idempotent: a record already in the target
// form comes back unchanged.
import { readFileSync } from "node:fs";
import path from "node:path";
import { formatValue, parseFrontmatter } from "../../../lib/frontmatter.js";
import {
  AMENDS_KEY,
  AUDIENCE_KEY,
  OKF_STATUS,
  SUPERSEDED_BY_KEY,
  bodyProblems,
  fenceScanner,
  fieldProblems,
  pathKey,
  refKey,
} from "../../../lib/records.js";
import { readLibrary } from "./library-io.js";
import { writeAllOrNone } from "./library-migrate.write.js";

/** Section caps on non-blank lines; overflow moves to the end of `## Context`. */
const CAPS = { "## Why": 3, "## Rejected": 5, "## Consequences": 3 };
const TOTAL_CAP = 20;
/** Frontmatter keys that lead the output, in order; `generated` goes last. */
const LEAD = ["type", "title", "description", "status"];
const DROPPED = new Set(["name", "kind", "date"]);

/**
 * A unit is what moves between sections as one piece: one plain line, or a whole fenced block.
 * @typedef {{ lines: string[], n: number, gap: boolean, code: boolean }} Unit
 * `n` = its non-blank lines, `gap` = a blank line stood before it.
 */
/** @typedef {{ heading: string, units: Unit[] }} Section */

/**
 * Split body text into units; `##` lines outside fences become section boundaries.
 * @param {string} body
 * @returns {{ preamble: Unit[], sections: Section[] }}
 */
function parseBody(body) {
  /** @type {Unit[]} */
  const preamble = [];
  /** @type {Section[]} */
  const sections = [];
  let units = preamble;
  let gap = false;
  /** @type {Unit | null} */
  let fence = null;
  const scan = fenceScanner();
  for (const raw of body.split("\n")) {
    const text = raw.trimEnd();
    const state = scan(text);
    if (fence) {
      fence.lines.push(text);
      if (text.trim()) fence.n += 1;
      if (state === "close") fence = null;
      continue;
    }
    if (!text.trim()) {
      gap = true;
      continue;
    }
    if (!state && text.startsWith("## ")) {
      units = [];
      sections.push({ heading: text, units });
      gap = false;
      continue;
    }
    const unit = { lines: [text], n: 1, gap, code: state === "open" };
    units.push(unit);
    gap = false;
    if (state === "open") fence = unit;
  }
  return { preamble, sections };
}

/** @param {string} text @param {boolean} [gap] @returns {Unit} */
const line = (text, gap = true) => ({ lines: [text], n: 1, gap, code: false });

/** A unit that can be the decision line: a plain, non-heading line. @param {Unit} u */
const plain = (u) => !u.code && !u.lines[0]?.startsWith("#");

/** A line that opens a new list item. @param {string} s */
const ITEM = /^\s*([-*+]|\d+[.)]|\(\d+\))\s/;

/**
 * Remove and return the first paragraph (bullet marker stripped) joined with single spaces, or "".
 * The paragraph is the first plain unit plus the plain units right after it with no blank line
 * between; a heading, a fence or a new list item ends it.
 * @param {Unit[]} units
 */
function takeDecision(units) {
  const at = units.findIndex(plain);
  if (at === -1) return "";
  let end = at + 1;
  for (let u = units[end]; u && plain(u) && !u.gap && !ITEM.test(u.lines[0] ?? ""); u = units[end])
    end += 1;
  return units
    .splice(at, end - at)
    .map((u) => (u.lines[0] ?? "").trim())
    .join(" ")
    .replace(/^[-*] /, "");
}

/** A line that would be read as structure: heading, list item, fence. */
const STRUCTURE = /^\s*(#|[-*+]\s|\d+[.)]|\(\d+\)|`{3}|~{3})/;

/** A fallback line (frontmatter text written into the body) that would read as structure is bolded. @param {string} s */
const safe = (s) => (STRUCTURE.test(s) ? `**${s}**` : s);

/** Text up to the first `.`, `!` or `?` followed by space or end, else the whole line. @param {string} s */
const firstSentence = (s) => s.match(/^(.*?[.!?])(\s|$)/)?.[1] ?? s;

/** A non-leading `# ` line outside a fence is not allowed in a body: bold it. @param {Unit[]} units */
const boldH1s = (units) =>
  units.map((u) =>
    !u.code && u.lines[0]?.startsWith("# ") ? line(`**${u.lines[0].slice(2)}**`, u.gap) : u,
  );

/**
 * Move units past a non-blank cap into `overflow`; the cut is at a whole unit.
 * @param {Unit[]} units @param {number} cap @param {Unit[]} overflow
 */
function capUnits(units, cap, overflow) {
  let used = 0;
  const at = units.findIndex((u) => (used += u.n) > cap);
  if (at === -1) return units;
  overflow.push(...units.slice(at));
  return units.slice(0, at);
}

/**
 * The parsed body regrouped into the standard sections.
 * @param {{ preamble: Unit[], sections: Section[] }} parsed
 */
function regroup({ preamble, sections }) {
  /** @type {Map<string, Unit[]>} */
  const known = new Map();
  /** @type {Unit[]} */
  const demoted = [];
  for (const s of sections) {
    const units = boldH1s(s.units);
    if (s.heading === "## Changes") continue;
    if (
      ["## Decision", "## Why", "## Context", "## Rejected", "## Consequences"].includes(s.heading)
    )
      known.set(s.heading, [...(known.get(s.heading) ?? []), ...units]);
    else demoted.push(line(`**${s.heading.slice(3).trim()}**`), ...units);
  }
  return { known, demoted, preamble: boldH1s(preamble) };
}

/**
 * Body text in the standard shape (decision line, Why, Context, Rejected, Consequences).
 * @param {{ preamble: Unit[], sections: Section[] }} parsed
 * @param {string} decision   the decision line, already chosen
 * @param {string} description
 */
function buildSections(parsed, decision, description) {
  const { known, demoted, preamble } = regroup(parsed);
  const decisionRest = known.get("## Decision") ?? [];
  /** @type {Unit[]} */
  const overflow = [];
  /** @type {Record<string, Unit[]>} */
  const capped = {};
  for (const [h, cap] of Object.entries(CAPS))
    capped[h] = capUnits(known.get(h) ?? [], cap, overflow);
  if (!capped["## Why"]?.length) capped["## Why"] = [line(safe(description))];
  const context = [
    ...decisionRest,
    ...preamble,
    ...(known.get("## Context") ?? []),
    ...demoted,
    ...overflow,
  ];
  return {
    decision,
    why: capped["## Why"] ?? [],
    context,
    rejected: capped["## Rejected"] ?? [],
    consequences: capped["## Consequences"] ?? [],
  };
}

/** @param {Unit[]} units */
function renderUnits(units) {
  /** @type {string[]} */
  const out = [];
  units.forEach((u, i) => {
    if (i > 0 && u.gap) out.push("");
    out.push(...u.lines);
  });
  return out;
}

/** @param {ReturnType<typeof buildSections>} s @param {boolean} withContext */
function renderBody(s, withContext) {
  /** @type {[string, Unit[]][]} */
  const parts = [
    ["## Why", s.why],
    ["## Context", withContext ? s.context : []],
    ["## Rejected", s.rejected],
    ["## Consequences", s.consequences],
  ];
  const out = [s.decision];
  for (const [h, units] of parts)
    if (units.length || h === "## Why") out.push("", h, "", ...renderUnits(units));
  return `${out.join("\n")}\n`;
}

/** @param {string} text */
const nonBlank = (text) => text.split("\n").filter((l) => l.trim()).length;

/**
 * Render, dropping trailing Context units (then the Context heading) until the total cap fits.
 * Past that the body is left as is for the strict check to report.
 * @param {ReturnType<typeof buildSections>} s
 */
function fitBody(s) {
  const context = [...s.context];
  let body = renderBody({ ...s, context }, true);
  while (nonBlank(body) > TOTAL_CAP && context.length) {
    context.pop();
    body = renderBody({ ...s, context }, true);
  }
  return nonBlank(body) > TOTAL_CAP ? renderBody(s, false) : body;
}

/**
 * Raw `key: value` lines of a frontmatter block (last wins, like parseFrontmatter); a key's
 * continuation lines (a wrapped list) stay with it.
 * @param {string} text
 * @returns {Map<string, string>}
 */
function rawFields(text) {
  /** @type {Map<string, string>} */
  const out = new Map();
  if (!text.startsWith("---\n")) return out;
  const close = text.indexOf("\n---", 4);
  if (close === -1) return out;
  /** @type {string | undefined} */
  let last;
  for (const l of text.slice(4, close).split("\n")) {
    const key = l.match(/^([A-Za-z][\w-]*):/)?.[1];
    if (key) {
      out.delete(key);
      out.set(key, l);
      last = key;
    } else if (last && l.trim()) out.set(last, `${out.get(last)}\n${l}`);
  }
  return out;
}

/** UTC date of a Date as YYYY-MM-DD. @param {Date} d */
const ymd = (d) => d.toISOString().slice(0, 10);

/** A frontmatter value as a scalar string ("" for lists, mappings, absent). @param {unknown} v */
const scalar = (v) => (typeof v === "string" ? v : "");

/** @param {string} k @param {import("../../../lib/frontmatter.js").FrontmatterValue} v */
const set = (k, v) => `${k}: ${formatValue(v)}`;

/** An empty parsed value (`key:` or `[]`): the key is dropped. @param {unknown} v */
const empty = (v) => v === "" || (Array.isArray(v) && !v.length);

/** The status line: a legacy word mapped, anything else kept as written. @param {string} raw @param {string} status */
const statusLine = (raw, status) =>
  status in OKF_STATUS
    ? set("status", OKF_STATUS[/** @type {keyof typeof OKF_STATUS} */ (status)])
    : raw;

/** v0.2 key → its v0.3 own key (§4.1 Extensions); `supersedes` is handled on its own. */
const RENAMES = new Map([
  ["amends", AMENDS_KEY],
  ["audience", AUDIENCE_KEY],
]);

/**
 * The migrated frontmatter lines.
 * @param {Map<string, string>} raw  raw lines of the input block
 * @param {import("../../../lib/frontmatter.js").FrontmatterData} data
 * @param {{ folder: string, title: string, description: string, mtime: Date }} o
 */
function buildFields(raw, data, o) {
  const date = scalar(data.date) || ymd(o.mtime);
  const out = [
    set("type", o.folder),
    raw.get("title") ?? set("title", o.title),
    raw.get("description") ?? set("description", o.description),
  ];
  const status = raw.get("status");
  if (status !== undefined) out.push(statusLine(status, scalar(data.status)));
  // A parsed list is written single-line; anything else (a list that failed to parse included)
  // keeps its raw lines, continuation lines too, for the strict check to report. Empty: dropped.
  // A v0.2 key is written under its own key (#76) unless that key is there too (strict reports it).
  for (const [k, l] of raw) {
    if (LEAD.includes(k) || DROPPED.has(k) || k === "generated" || empty(data[k])) continue;
    const v = data[k];
    const own = RENAMES.get(k);
    const key = own && !raw.has(own) ? own : k;
    out.push(Array.isArray(v) ? set(key, v) : `${key}${l.slice(k.length)}`);
  }
  out.push(
    raw.get("generated") ?? set("generated", { by: "human:migrate", at: `${date}T00:00:00Z` }),
  );
  return out;
}

/** Remove a leading H1 from the preamble; its text, or "". @param {Unit[]} preamble */
function takeH1(preamble) {
  const first = preamble[0];
  if (!first || first.code || !first.lines[0]?.startsWith("# ")) return "";
  preamble.shift();
  return first.lines[0].slice(2).trim();
}

/**
 * Drop a leading H1 from the preamble; pick the decision line, title and description.
 * @param {{ preamble: Unit[], sections: Section[] }} parsed  mutated: H1 and decision removed
 * @param {import("../../../lib/frontmatter.js").FrontmatterData} fm @param {string} slug
 */
function head(parsed, fm, slug) {
  const h1Text = takeH1(parsed.preamble);
  const title = scalar(fm.title) || h1Text || slug;
  // With a description it IS the decision line (as `new` writes it); the whole old
  // `## Decision` section then opens Context (buildSections). Without one: the first paragraph.
  if (scalar(fm.description))
    return { decision: safe(scalar(fm.description)), title, description: scalar(fm.description) };
  const decisionSection = parsed.sections.find((s) => s.heading === "## Decision");
  const decision = takeDecision(decisionSection?.units ?? []) || takeDecision(parsed.preamble);
  const description = firstSentence(decision) || title;
  return { decision: decision || safe(description), title, description };
}

/**
 * Migrate one record's text to the #73 standard, `amends`/`audience` under their own keys.
 * `supersedes` stays: only a pass over the whole library (migrateLibraryV03, which the CLI
 * `migrate` runs first) can turn it into `superseded_by` on the replaced record.
 * @param {{ text: string, folder: string, slug: string, mtime: Date }} input
 *   folder = the kind folder name (always the output `type`), mtime = the file's mtime (default `generated.at`)
 * @returns {{ text: string, changed: boolean }}
 */
export function migrateRecord({ text: input, folder, slug, mtime }) {
  const text = input.replace(/\r\n/g, "\n");
  const { data, body } = parseFrontmatter(text);
  if (data && !fieldProblems(data, { strict: true, folder }).length && !bodyProblems(body).length)
    return { text, changed: text !== input };
  const fm = data ?? {};
  const parsed = parseBody(body);
  const { decision, title, description } = head(parsed, fm, slug);
  const sections = buildSections(parsed, decision, description);
  const fields = buildFields(rawFields(text), fm, { folder, title, description, mtime });
  return { text: `---\n${fields.join("\n")}\n---\n\n${fitBody(sections)}`, changed: true };
}

/** @typedef {{ key: string, lines: string[] }} Group  one frontmatter key with its continuation lines */
/**
 * @typedef {object} RootFile
 * @property {string} key   `kind/slug`
 * @property {string} kind
 * @property {string} rel   `kind/slug.md`
 * @property {string} file  absolute path
 * @property {string} text
 * @property {import("../../../lib/frontmatter.js").FrontmatterData} data
 */

/**
 * Split a frontmatter block into key groups (a key line plus the non-blank, non-key lines after
 * it; a blank or leading line is its own group with key ""), keeping the line ending (LF or CRLF).
 * Joining the groups back gives the text byte for byte. Null when there is no block.
 * @param {string} text
 */
function splitBlock(text) {
  const eol = text.startsWith("---\r\n") ? "\r\n" : "\n";
  if (!text.startsWith(`---${eol}`)) return null;
  const close = text.indexOf(`${eol}---`, 3);
  if (close === -1) return null;
  /** @type {Group[]} */
  const groups = [];
  for (const l of text.slice(3 + eol.length, close).split(eol)) {
    const key = l.match(/^([A-Za-z][\w-]*):/)?.[1];
    const prev = groups[groups.length - 1];
    if (!key && prev?.key && l.trim()) prev.lines.push(l);
    else groups.push({ key: key ?? "", lines: [l] });
  }
  /** @param {Group[]} gs */
  const join = (gs) => `---${eol}${gs.flatMap((g) => g.lines).join(eol)}${text.slice(close)}`;
  return { groups, join };
}

/**
 * Every record file of one root (the library gate's walk, readLibrary: `<root>/<kind>/*.md`,
 * reserved names skipped); a file with no frontmatter is not a record and is left alone.
 * @param {string} root
 * @returns {RootFile[]}
 */
function readRoot(root) {
  /** @type {RootFile[]} */
  const out = [];
  for (const kd of readLibrary(root, { strict: false }))
    for (const slug of kd.bodies.keys()) {
      const file = path.join(kd.dir, `${slug}.md`);
      const text = readFileSync(file, "utf8");
      const { data } = parseFrontmatter(text);
      const kind = kd.kind;
      if (data)
        out.push({ key: `${kind}/${slug}`, kind, rel: `${kind}/${slug}.md`, file, text, data });
    }
  return out;
}

/**
 * The v0.2 `supersedes` links turned around: old record key → the key of the record replacing it.
 * A link to a missing record, to itself, or a record replaced by two records is a problem.
 * @param {RootFile[]} files @param {string[]} problems  filled
 */
function replacements(files, problems) {
  const keys = new Set(files.map((f) => f.key));
  /** @type {Map<string, string>} */
  const by = new Map();
  for (const f of files)
    for (const ref of [f.data.supersedes ?? []].flat()) {
      if (typeof ref !== "string" || !ref) continue;
      const old = refKey(ref, f.kind);
      if (old === f.key) problems.push(`${f.rel}: supersedes itself`);
      else if (!keys.has(old))
        problems.push(`${f.rel}: supersedes \`${ref}\`, which is not in the library`);
      else if (by.has(old) && by.get(old) !== f.key)
        problems.push(`${old}.md: superseded by both ${by.get(old)}.md and ${f.rel}`);
      else by.set(old, f.key);
    }
  return by;
}

/**
 * One group under v0.3: dropped (`supersedes`; a v0.2 key whose own key is already there with the
 * same value), renamed (v0.2 → own key), or kept. A v0.2 key and its own key with different values
 * is a problem.
 * @param {Group} g @param {RootFile} f @param {string[]} changes @param {string[]} problems
 * @returns {Group[]}
 */
function rewriteGroup(g, f, changes, problems) {
  if (g.key === "supersedes") {
    changes.push("supersedes removed (now superseded_by on the old record)");
    return [];
  }
  const to = RENAMES.get(g.key);
  if (!to) return [g];
  if (!(to in f.data)) {
    changes.push(`${g.key} → ${to}`);
    const [first = "", ...rest] = g.lines;
    return [{ key: to, lines: [`${to}${first.slice(g.key.length)}`, ...rest] }];
  }
  if (JSON.stringify(f.data[to]) !== JSON.stringify(f.data[g.key]))
    problems.push(`${f.rel}: \`${g.key}\` and \`${to}\` differ; keep one by hand`);
  else changes.push(`${g.key} dropped (same as ${to})`);
  return [];
}

/**
 * One record's v0.3 text and what changed. `next` = the key of the record replacing it, if any.
 * @param {RootFile} f @param {string | undefined} next @param {string[]} problems
 */
function rewriteRecord(f, next, problems) {
  /** @type {string[]} */
  const changes = [];
  const block = splitBlock(f.text);
  if (!block) return { text: f.text, changes };
  const groups = block.groups.flatMap((g) => rewriteGroup(g, f, changes, problems));
  const have = f.data[SUPERSEDED_BY_KEY];
  if (next && typeof have === "string" && have && pathKey(have, f.kind) !== next)
    problems.push(`${f.rel}: ${SUPERSEDED_BY_KEY} \`${have}\`, but ${next}.md supersedes it`);
  else if (next && !have) {
    groups.push({ key: SUPERSEDED_BY_KEY, lines: [set(SUPERSEDED_BY_KEY, `/${next}.md`)] });
    changes.push(`${SUPERSEDED_BY_KEY}: /${next}.md added`);
  }
  return { text: block.join(groups), changes };
}

/**
 * How many replacements follow `key` in `by` (old key → the key replacing it). Written in falling
 * depth, an old record gains `superseded_by` before the record replacing it loses `supersedes`, so
 * a write cut between two renames leaves each link in one of its two forms and a rerun ends it.
 * @param {Map<string, string>} by @param {string} key @returns {number}
 */
function chainDepth(by, key) {
  let n = 0;
  for (let k = by.get(key); k !== undefined && n <= by.size; k = by.get(k)) n++;
  return n;
}

/**
 * Rewrite one library root from OKF v0.2 to v0.3 (#76): `supersedes: [X]` on a new record becomes
 * `superseded_by: /<kind>/<slug>.md` (the new record, root form, §6) on X and leaves the new record;
 * `amends` → `x-xenomoon-amends`, `audience` → `x-xenomoon-audience`. Every other line and the body
 * stay byte for byte. Repeatable: a v0.3 or mixed root gets only what is left to do. Any problem (a
 * link to a missing record, conflicting keys) writes nothing for the whole root; so does `dryRun`;
 * a write error puts back the files already written and is returned as the root's problem.
 * @param {string} root
 * @param {{ dryRun?: boolean, io?: import("./library-migrate.write.js").WriteIo }} [opts]  io: tests
 * @returns {{ changes: { file: string, changes: string[] }[], problems: string[], wrote: boolean }}
 *   file = `kind/slug.md`; wrote = files were written
 */
export function migrateLibraryV03(root, { dryRun = false, io } = {}) {
  const files = readRoot(root);
  /** @type {string[]} */
  const problems = [];
  const by = replacements(files, problems);
  /** @type {{ file: string, changes: string[] }[]} */
  const changes = [];
  /** @type {{ w: [string, string, string], depth: number }[]} */
  const writes = [];
  for (const f of files) {
    const out = rewriteRecord(f, by.get(f.key), problems);
    if (!out.changes.length) continue;
    changes.push({ file: f.rel, changes: out.changes });
    writes.push({ w: [f.file, out.text, f.text], depth: chainDepth(by, f.key) });
  }
  if (dryRun || problems.length || writes.length === 0) return { changes, problems, wrote: false };
  writes.sort((a, b) => b.depth - a.depth);
  const failed = writeAllOrNone(
    writes.map((x) => x.w),
    io,
  );
  if (failed) return { changes, problems: [failed], wrote: false };
  return { changes, problems, wrote: true };
}
