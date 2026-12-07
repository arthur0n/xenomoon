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
const HEADING = /^##\s/;
const SEVERITY_HEADING = /^##\s*\[(P[0-3])\]\s*(.*)$/;
// The kind mark R1 asks for right after the severity (codex-prompts.js): `[business]` or `[tech]`,
// any case, whitespace allowed before it. Any other bracket text stays in the title.
const KIND_MARK = /^\[(business|tech)\]\s*/i;
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** A finding's kind: a finding saved before kinds existed has none and counts as tech.
 * @param {DesignFinding} f @returns {"business" | "tech"} */
export const findingKind = (f) => f.kind ?? "tech";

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

/** The one TOTAL trailer, outside any fence and the last non-blank line: where it sits and what
 * it declares. @param {string[]} lines @param {boolean[]} fenced
 * @returns {{ at: number, total: number, counts: Record<Severity, number> } | { error: string }} */
function readTotal(lines, fenced) {
  const at = lines.flatMap((l, i) => (!fenced[i] && TOTAL_LINE.test(l.trim()) ? [i] : []));
  if (at.length !== 1) {
    return { error: `expected exactly one line ${TOTAL_FORMAT}; found ${at.length}` };
  }
  const index = at[0] ?? lines.length;
  if (lines.slice(index + 1).some((l) => l.trim() !== ""))
    return { error: "expected the TOTAL line to be the last line; found text after it" };
  const line = (lines[index] ?? "").trim();
  const m = TOTAL_SHAPE.exec(line);
  if (!m) return { error: `expected the TOTAL line as ${TOTAL_FORMAT}; found "${line}"` };
  const counts = { P0: Number(m[2]), P1: Number(m[3]), P2: Number(m[4]), P3: Number(m[5]) };
  return { at: index, total: Number(m[1]), counts };
}

/** Each `## ` heading up to the next heading (or the end of `body`) is one block; text before the
 * first heading is preamble. A heading inside a fence is text. @param {string[]} body
 * @param {boolean[]} fenced @returns {{ findings: DesignFinding[] } | { error: string }} */
function readBlocks(body, fenced) {
  const starts = body.flatMap((l, i) => (!fenced[i] && HEADING.test(l) ? [i] : []));
  /** @type {DesignFinding[]} */
  const findings = [];
  for (const [k, start] of starts.entries()) {
    const headLine = (body[start] ?? "").trim();
    const head = SEVERITY_HEADING.exec(headLine);
    if (!head) {
      return {
        error: `expected block ${k + 1} to start with \`## [P0..P3] <title>\`; found "${headLine}"`,
      };
    }
    const rest = (head[2] ?? "").trim();
    const mark = KIND_MARK.exec(rest);
    const kind = mark?.[1]?.toLowerCase() === "business" ? "business" : "tech";
    const title = mark ? rest.slice(mark[0].length).trim() : rest;
    if (title === "") {
      return { error: `expected block ${k + 1} to have a title after [${head[1]}]; found none` };
    }
    const text = body
      .slice(start, starts[k + 1] ?? body.length)
      .join("\n")
      .trim();
    const severity = /** @type {Severity} */ (head[1]);
    findings.push({ id: `F${k + 1}`, severity, kind, title, text });
  }
  return { findings };
}

/** Fences, the TOTAL trailer, the finding blocks, and the trailer's counts checked against the
 * blocks. Shared by both readers below, so the TOTAL line is read in one place only.
 * @param {string} prose a non-empty string
 * @returns {{ findings: DesignFinding[], line: string, total: number, counts: Record<Severity, number> } | { error: string }} */
function readFindings(prose) {
  const lines = prose.replace(/\r\n?/g, "\n").split("\n");
  const fence = fencedLines(lines);
  if ("error" in fence) return fence;
  const total = readTotal(lines, fence.fenced);
  if ("error" in total) return total;
  const blocks = readBlocks(lines.slice(0, total.at), fence.fenced);
  if ("error" in blocks) return blocks;
  const { findings } = blocks;
  if (findings.length !== total.total) {
    return {
      error: `expected ${total.total} finding blocks (TOTAL line); found ${findings.length}`,
    };
  }
  /** @type {Record<Severity, number>} */
  const found = { P0: 0, P1: 0, P2: 0, P3: 0 };
  for (const f of findings) found[f.severity]++;
  if (SEVERITIES.some((s) => found[s] !== total.counts[s])) {
    return {
      error: `expected ${countsText(total.counts)} (TOTAL line); found ${countsText(found)}`,
    };
  }
  const line = (lines[total.at] ?? "").trim();
  return { findings, line, total: total.total, counts: total.counts };
}

/**
 * The one strict reader of Codex's TOTAL line, for the design attack and the audit alike: the
 * line's shape, and its total and per-severity counts against the `## [P0..P3]` finding blocks.
 * @param {string} prose
 * @returns {{ line: string, total: number, counts: Record<Severity, number> } | { error: string }}
 */
export function readFindingsTotal(prose) {
  if (typeof prose !== "string" || prose.trim() === "") {
    return { error: "expected Codex's review text; found an empty result" };
  }
  const r = readFindings(prose);
  return "error" in r ? r : { line: r.line, total: r.total, counts: r.counts };
}

/**
 * Read the prose Codex returned for a design attack into its findings.
 * @param {string} prose
 * @returns {{ findings: DesignFinding[] } | { error: string }}
 */
export function parseDesignFindings(prose) {
  if (typeof prose !== "string" || prose.trim() === "") {
    return { error: "expected the Codex design-attack text; found an empty result" };
  }
  const r = readFindings(prose);
  return "error" in r ? r : { findings: r.findings };
}
