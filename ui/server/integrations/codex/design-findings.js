// Format parsed (ui/server/mcp-tools/codex-prompts.js, LADDER_AND_OUTPUT shared by audit + design attack):
//   :22 "Output — markdown, findings ordered P0 first, one block each:"
//   :23 "## [P0] <one-line title>"   (then :24-27 "- where:" / "- what:" / "- why:" / "- fix:")
//   :29 "End with exactly one line: TOTAL: <n> findings (<a> P0, <b> P1, <c> P2, <d> P3)"
// Pure: no disk, no config, no process. A missing or broken result is an error, never "no findings".

/** @typedef {import("../../../lib/types.js").DesignFinding} DesignFinding */
/** @typedef {DesignFinding["severity"]} Severity */

/** @type {Severity[]} */
const SEVERITIES = ["P0", "P1", "P2", "P3"];
const TOTAL_LINE = /^TOTAL:/;
const TOTAL_SHAPE =
  /^TOTAL:\s*(\d+)\s+findings?\s*\(\s*(\d+)\s*P0\s*,\s*(\d+)\s*P1\s*,\s*(\d+)\s*P2\s*,\s*(\d+)\s*P3\s*\)\s*$/;
const TOTAL_FORMAT = "`TOTAL: <n> findings (<a> P0, <b> P1, <c> P2, <d> P3)`";
// A block heading: `##` after at most three spaces (#214: Codex sometimes indents it by one).
const HEADING = /^ {0,3}##\s/;
const SEVERITY_HEADING = /^##\s*\[(P[0-3])\]\s*(.*)$/;
// Any heading-like line that names a severity: when it is no block heading, a finding would be
// skipped, so it is an error, never a silent miss (#214).
// Emphasis marks before the severity (`### **[P1]`) count too.
const FINDING_LIKE = /^\s*#+[\s*_`]*\[P\d\]/i;
// The kind mark R1 asks for right after the severity (codex-prompts.js): `[business]` or `[tech]`,
// any case, whitespace allowed before it. Any other bracket text stays in the title.
const KIND_MARK = /^\[(business|tech)\]\s*/i;
// A `## ` heading with no P<digit> and no kind mark is an extra section (#275), e.g. the reviewer's
// own `## Attack list`: it is skipped and ends the finding before it. Any heading that names a
// severity or a kind stays a finding heading, so a broken one is still an error.
const SEVERITY_OR_MARK = /P\d|\[(?:business|tech)\]/i;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** A finding's kind: a finding saved before kinds existed has none and counts as tech.
 * @param {DesignFinding} f @returns {"business" | "tech"} */
export const findingKind = (f) => f.kind ?? "tech";

/** Whether `l` is the heading of an extra section (#275). @param {string} l */
const isExtraSection = (l) => HEADING.test(l) && !SEVERITY_OR_MARK.test(l);

/** Whether `l` starts a finding block: a `## ` heading that is no extra section (#275). The
 * re-check reads its EARLIER lines up to the first one. @param {string} l @returns {boolean} */
export const isFindingHeading = (l) => HEADING.test(l) && !isExtraSection(l);

// A body line that declares a severity (`Severity: P1`, `- **Severity:** [P1]`): an extra section
// holding one is a finding in another shape, so it is refused, never skipped (#275).
const SEVERITY_DECL = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(?:\*\*|__)?severity\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*\[?\s*P[0-3]/i; // prettier-ignore

/** The error for the first extra section in `lines[from..to)` whose body declares a severity, or
 * "". @param {string[]} lines @param {boolean[]} fenced @param {number} from @param {number} to */
function declaredSection(lines, fenced, from, to) {
  let head = "";
  for (let i = from; i < to; i++) {
    const l = lines[i] ?? "";
    if (!fenced[i] && HEADING.test(l)) head = isExtraSection(l) ? l.trim() : "";
    else if (head && SEVERITY_DECL.test(l))
      return `expected a section that declares a severity to be a \`## [P0..P3] <title>\` finding; found "${head}" with "${l.trim()}"`;
  }
  return "";
}

/** @param {Record<Severity, number>} c @returns {string} */
const countsText = (c) => SEVERITIES.map((s) => `${c[s]} ${s}`).join(", ");

/** The fence a line opens (CommonMark): after at most three spaces, a run of 3+ backticks or 3+
 * tildes; a backtick run whose info string holds a backtick is not a fence.
 * @param {string} l @returns {string} the run, or "" */
function openingRun(l) {
  const m = FENCE_OPEN.exec(l);
  if (!m) return "";
  const run = m[1] ?? "";
  return run.startsWith("`") && (m[2] ?? "").includes("`") ? "" : run;
}

/** Whether `l` closes a fence opened by `run`: after at most three spaces, a run of the same
 * character at least as long, then only spaces. @param {string} l @param {string} run */
function closes(l, run) {
  const close = FENCE_CLOSE.exec(l)?.[1] ?? "";
  return close[0] === run[0] && close.length >= run.length;
}

/** Which lines sit inside a fenced code block (the fence lines included), by CommonMark's fence
 * rule: see `openingRun` and `closes`; every line between is fenced, whatever it holds. Fenced
 * lines are plain text of the block they are in. An unclosed fence is an error.
 * Fences inside list items or blockquotes are read by these same line rules (no containers).
 * @param {string[]} lines @returns {{ fenced: boolean[] } | { error: string }} */
function fencedLines(lines) {
  /** @type {boolean[]} */
  const fenced = [];
  /** @type {{ run: string, at: number } | null} */
  let open = null;
  for (const [i, l] of lines.entries()) {
    if (open) {
      fenced.push(true);
      if (closes(l, open.run)) open = null;
      continue;
    }
    const run = openingRun(l);
    if (run) open = { run, at: i };
    fenced.push(open !== null);
  }
  if (open)
    return {
      error: `expected every code fence to be closed; found an unclosed fence at line ${open.at + 1}`,
    };
  return { fenced };
}

/** What follows the TOTAL line: nothing, or only extra sections (#275); a finding after it is an
 * error. @param {string[]} lines @param {boolean[]} fenced @param {number} index the TOTAL line
 * @returns {{ skipped: number } | { error: string }} */
function readAfterTotal(lines, fenced, index) {
  const after = lines.map((l, i) => ({ l, i })).slice(index + 1);
  const first = after.find(({ l }) => l.trim() !== "");
  if (!first) return { skipped: 0 };
  if (fenced[first.i] || !isExtraSection(first.l))
    return { error: "expected the TOTAL line to be the last line; found text after it" };
  const out = after.filter(({ i }) => !fenced[i]);
  const finding = out.find(({ l }) => FINDING_LIKE.test(l) || isFindingHeading(l));
  if (finding) return { error: `expected no finding after the TOTAL line; found "${finding.l}"` };
  const declared = declaredSection(lines, fenced, index + 1, lines.length);
  if (declared) return { error: declared };
  return { skipped: out.filter(({ l }) => isExtraSection(l)).length };
}

/** The one TOTAL trailer, outside any fence and followed only by extra sections: where it sits, its
 * text, what it declares (null when its shape is wrong) and how many sections follow it.
 * @param {string[]} lines @param {boolean[]} fenced
 * @returns {{ at: number, line: string, skipped: number, declared: { total: number, counts: Record<Severity, number> } | null } | { error: string }} */
function readTotal(lines, fenced) {
  const at = lines.flatMap((l, i) => (!fenced[i] && TOTAL_LINE.test(l.trim()) ? [i] : []));
  if (at.length !== 1) {
    return { error: `expected exactly one line ${TOTAL_FORMAT}; found ${at.length}` };
  }
  const index = at[0] ?? lines.length;
  const tail = readAfterTotal(lines, fenced, index);
  if ("error" in tail) return tail;
  const line = (lines[index] ?? "").trim();
  const m = TOTAL_SHAPE.exec(line);
  if (!m) return { at: index, line, skipped: tail.skipped, declared: null };
  const counts = { P0: Number(m[2]), P1: Number(m[3]), P2: Number(m[4]), P3: Number(m[5]) };
  return { at: index, line, skipped: tail.skipped, declared: { total: Number(m[1]), counts } };
}

/** Each `## ` heading up to the next heading (or the end of `body`) is one block; text before the
 * first heading is preamble. A heading inside a fence is text. A finding-like heading outside a
 * fence that is no block heading is an error. An extra section's block (#275) is skipped and
 * counted in `skipped`. @param {string[]} body
 * @param {boolean[]} fenced @returns {{ findings: DesignFinding[], skipped: number } | { error: string }} */
function readBlocks(body, fenced) {
  const odd = body.findIndex((l, i) => !fenced[i] && FINDING_LIKE.test(l) && !HEADING.test(l));
  if (odd >= 0)
    return {
      error:
        "expected every finding to start with `## [P0..P3] <title>` (at most three spaces " +
        `before it); found "${body[odd]}" at line ${odd + 1}`,
    };
  const declared = declaredSection(body, fenced, 0, body.length);
  if (declared) return { error: declared };
  const starts = body.flatMap((l, i) => (!fenced[i] && HEADING.test(l) ? [i] : []));
  /** @type {DesignFinding[]} */
  const findings = [];
  let skipped = 0;
  for (const [k, start] of starts.entries()) {
    const headLine = (body[start] ?? "").trim();
    if (isExtraSection(headLine)) {
      skipped++;
      continue;
    }
    const n = findings.length + 1;
    const head = SEVERITY_HEADING.exec(headLine);
    if (!head) {
      return {
        error: `expected block ${n} to start with \`## [P0..P3] <title>\`; found "${headLine}"`,
      };
    }
    const rest = (head[2] ?? "").trim();
    const mark = KIND_MARK.exec(rest);
    const kind = mark?.[1]?.toLowerCase() === "business" ? "business" : "tech";
    const title = mark ? rest.slice(mark[0].length).trim() : rest;
    if (title === "") {
      return { error: `expected block ${n} to have a title after [${head[1]}]; found none` };
    }
    const text = body
      .slice(start, starts[k + 1] ?? body.length)
      .join("\n")
      .trim();
    const severity = /** @type {Severity} */ (head[1]);
    findings.push({ id: `F${n}`, severity, kind, title, text });
  }
  return { findings, skipped };
}

/** The TOTAL line the blocks give. @param {Record<Severity, number>} c @returns {string} */
const totalLine = (c) =>
  `TOTAL: ${SEVERITIES.reduce((n, s) => n + c[s], 0)} findings (${countsText(c)})`;

/** Fences, the TOTAL trailer and the finding blocks. The blocks are the count (#214): with blocks,
 * a TOTAL line of a bad shape or with other counts is only a warning; with none, it must be a
 * valid zero. Shared by both readers below, so the TOTAL line is read in one place only.
 * @param {string} prose a non-empty string
 * @returns {{ findings: DesignFinding[], line: string, total: number, counts: Record<Severity, number>, warning?: string } | { error: string }} */
function readFindings(prose) {
  const lines = prose.replace(/\r\n?/g, "\n").split("\n");
  const fence = fencedLines(lines);
  if ("error" in fence) return fence;
  const trailer = readTotal(lines, fence.fenced);
  if ("error" in trailer) return trailer;
  const blocks = readBlocks(lines.slice(0, trailer.at), fence.fenced);
  if ("error" in blocks) return blocks;
  const { findings } = blocks;
  /** @type {Record<Severity, number>} */
  const counts = { P0: 0, P1: 0, P2: 0, P3: 0 };
  for (const f of findings) counts[f.severity]++;
  const { line, declared } = trailer;
  const result = { findings, line, total: findings.length, counts };
  if (findings.length === 0) {
    if (!declared) return { error: `expected the TOTAL line as ${TOTAL_FORMAT}; found "${line}"` };
    if (declared.total !== 0)
      return { error: `expected ${declared.total} finding blocks (TOTAL line); found 0` };
    if (SEVERITIES.some((s) => declared.counts[s] !== 0))
      return { error: `expected ${countsText(declared.counts)} (TOTAL line); found no block` };
    return result;
  }
  const agrees =
    declared?.total === findings.length &&
    SEVERITIES.every((s) => declared.counts[s] === counts[s]);
  if (agrees) return result;
  const n = findings.length;
  // #275: once a section was skipped, the TOTAL must agree, so a broken finding is never skipped.
  if (blocks.skipped + trailer.skipped > 0)
    return {
      error: `expected the TOTAL line to count the ${n} finding blocks read (${countsText(counts)}) once other \`## \` sections are skipped; found "${line}"`,
    };
  const warning = declared
    ? `the TOTAL line "${line}" does not match the ${n} finding blocks (${countsText(counts)}); the blocks are the count`
    : `the TOTAL line "${line}" is not ${TOTAL_FORMAT}; the ${n} finding blocks (${countsText(counts)}) are the count`;
  return { ...result, line: totalLine(counts), warning };
}

/**
 * The one reader of Codex's TOTAL line, for the design attack, the audit and the pull-request
 * review alike: the total and per-severity counts of the `## [P0..P3]` finding blocks, with
 * `warning` when the TOTAL line disagrees with them (then `line` is the one the blocks give).
 * @param {string} prose
 * @returns {{ line: string, total: number, counts: Record<Severity, number>, warning?: string } | { error: string }}
 */
export function readFindingsTotal(prose) {
  if (typeof prose !== "string" || prose.trim() === "") {
    return { error: "expected Codex's review text; found an empty result" };
  }
  const r = readFindings(prose);
  if ("error" in r) return r;
  const out = { line: r.line, total: r.total, counts: r.counts };
  return r.warning ? { ...out, warning: r.warning } : out;
}

/**
 * Read the prose Codex returned for a design attack into its findings, with `warning` when the
 * TOTAL line disagrees with the finding blocks (the blocks are the count).
 * @param {string} prose
 * @returns {{ findings: DesignFinding[], warning?: string } | { error: string }}
 */
export function parseDesignFindings(prose) {
  if (typeof prose !== "string" || prose.trim() === "") {
    return { error: "expected the Codex design-attack text; found an empty result" };
  }
  const r = readFindings(prose);
  if ("error" in r) return r;
  return r.warning ? { findings: r.findings, warning: r.warning } : { findings: r.findings };
}
