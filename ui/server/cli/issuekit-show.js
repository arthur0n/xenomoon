// issuekit show — the issue as a stage reads it, plus `--digest`: the compact view.
//
// Every pipeline stage re-pulls the issue thread through its own ad-hoc jq/python — the whole
// comment list, then a `select(test("🧪 QA —")) | last` on top. A token audit (2026-09-01, id
// issue-digest) measured one session fetching #295's thread 29 times (107k chars) and #289's 33
// times; single dumps ran 11–22k chars, and the ANALYSIS a builder needs as its spec came back
// whole every time (11.5k). The thread never changes shape between stages, so the view is
// deterministic: the NEWEST comment per lane, capped head+tail (the spec fields sit at the END
// of an analysis — a head-only cap deletes exactly what the next stage needs), the body, the
// labels, and every issuekit attempt flagged. One call, one shape, every stage.
//
// The lane selectors are the commit gate's (plugin/hooks/commit-gate.sh) and the review skill's:
// the newest `## 🔎 REVIEW —` AND the newest external `## 🔎 CODEX|INTERNAL REVIEW` are printed
// separately, because a lane pass can be superseded by a reviewer that never got folded in.
import { ghNode, resolveRepo, maybeSwitchUser, indent, mark, str } from "./issuekit-lib.js";
import { clean, kindOf } from "../../lib/issue-texts.js";
import { modeOf } from "../../lib/issue-kinds.js";
import { PRD_LINE } from "../../lib/issue-kinds.body.js";

/** @typedef {import("./issuekit-lib.js").Flags} Flags */
/** @typedef {import("./issuekit-lib.js").GhNode} GhNode */
/** @typedef {NonNullable<GhNode["comments"]>[number]} Comment */

/** The old-shape (pre-#114, unmarked) comments. The analysis and triage lanes read the same
 * regexes, so a lane and its `--piece` share one notion of an old comment. */
const ANALYSIS_RE = /(^|\n)## (🔬 )?ANALYSIS/;
const TRIAGE_RE = /(^|\n)## (🔍 )?Triage/i;

/** @typedef {"design" | "plan" | "proof" | "triage" | "screening" | "prd"} RecordPiece */

/** A list item line (`-`, `*`, `+`, `1.`, `1)`) or an indented continuation line. */
const LIST_LINE = /^(?:\s*(?:[-*+]|\d+[.)])\s|\s+\S)/;
const ACCEPTANCE_LINE = /^\s*\*\*Acceptance\b/;

/** What a line inside a fenced code block (its fence lines too) is replaced with: not blank (the
 * paragraphs keep their shape), not a PRD, Acceptance or list line, so it is never a candidate
 * and ends any block it would be part of. */
const FENCED_LINE = "\u0000";
/** A fence opening (CommonMark): up to three spaces, then three or more backticks (an info
 * string with no backtick) or three or more tildes. */
const FENCE_OPEN = /^ {0,3}(?:(`{3,})[^`]*|(~{3,}).*)$/;

/** `lines` with every line of a fenced code block, fence lines included, replaced by
 * FENCED_LINE. A block closes at a line of up to three spaces and a fence of the same character
 * at least as long, then only spaces; an unclosed block runs to the end. @param {string[]} lines */
function maskFences(lines) {
  /** @type {{ ch: string, len: number } | null} */
  let open = null;
  return lines.map((l) => {
    if (open) {
      const m = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(l);
      if (m?.[1]?.[0] === open.ch && m[1].length >= open.len) open = null;
      return FENCED_LINE;
    }
    const m = FENCE_OPEN.exec(l);
    if (!m) return l;
    const fence = m[1] ?? m[2] ?? "";
    open = { ch: fence[0] ?? "`", len: fence.length };
    return FENCED_LINE;
  });
}

/** The lines of `text` split into paragraphs (runs of non-blank lines), each with no line end
 * spaces; the lines of fenced code blocks are FENCED_LINE. @param {string} text */
const paragraphs = (text) =>
  maskFences(clean(text).split("\n"))
    .join("\n")
    .split(/\n\s*\n/)
    .map((p) => p.split("\n").map((l) => l.trimEnd()));

/** The lines before the first fenced line. @param {string[]} p */
const beforeFence = (p) => {
  const at = p.indexOf(FENCED_LINE);
  return at < 0 ? p : p.slice(0, at);
};

/**
 * The old-shape PRD link of a text (pre-#114, hand-written by the issue-intake skill): the first
 * line starting `**PRD:**`; when the next paragraph (or the rest of the PRD line's own
 * paragraph) starts with `**Acceptance`, that paragraph whole, then each following paragraph
 * whose every line is a list item or an indented continuation; it stops at the first paragraph
 * that is not. Blank lines between the kept paragraphs are kept as one. Lines inside a fenced
 * code block (``` or ~~~) are never a candidate nor part of the block: the block ends before the
 * first of them. Null when no line outside a fence starts `**PRD:**`.
 * @param {string} text @returns {string[] | null}
 */
export function oldPrdLines(text) {
  const paras = paragraphs(text);
  const at = paras.findIndex((p) => p.some((l) => PRD_LINE.test(l)));
  if (at < 0) return null;
  const own = /** @type {string[]} */ (paras[at]);
  const i = own.findIndex((l) => PRD_LINE.test(l));
  const tail = own.slice(i + 1);
  const rest = beforeFence(tail);
  const out = [/** @type {string} */ (own[i])];
  if (rest.length < tail.length && !rest.length) return out;
  const whole = rest.length ? tail : (paras[at + 1] ?? []);
  const first = rest.length ? rest : beforeFence(whole);
  if (!ACCEPTANCE_LINE.test(first[0] ?? "")) return out;
  if (!rest.length) out.push("");
  out.push(...first);
  if (first.length < whole.length) return out;
  for (const p of paras.slice(at + (rest.length ? 1 : 2))) {
    if (!p.every((l) => LIST_LINE.test(l))) break;
    out.push("", ...p);
  }
  return out;
}

/** The old-shape PRD of an issue as the text `--piece prd` prints, or null: read from the body,
 * failing that from the kept `original` comment (its quote marks taken off).
 * @param {GhNode} issue @returns {string | null} */
function oldPrd(issue) {
  const kept = (issue.comments ?? []).find((c) => kindOf(c.body) === "original")?.body ?? "";
  const lines =
    oldPrdLines(issue.body ?? "") ??
    oldPrdLines(
      kept
        .split("\n")
        .map((l) => l.replace(/^> ?/, ""))
        .join("\n"),
    );
  return lines
    ? [`old PRD link in the body of #${issue.number ?? "?"}:`, ...lines].join("\n")
    : null;
}

/** Per record piece: its name in `no <Name> on #N`, and for the kinds written by hand before
 * #114 the old-shape regex read when no marked comment exists. `lane`: the lane header words
 * for a marked and for an old comment. `oldText`: for a piece whose old shape is not a comment
 * (the PRD link in the body), the text that stands in for the comment. Proof and screening
 * have no old shape. */
/** @type {Readonly<Record<RecordPiece, { name: string, old?: RegExp, lane?: readonly [string, string], oldText?: (issue: GhNode) => string | null }>>} */
const RECORDS = Object.freeze({
  design: {
    name: "Design",
    old: ANALYSIS_RE,
    lane: ["approved Design", "old ANALYSIS comment, newest"],
  },
  plan: { name: "Plan", old: /(^|\n)## (📋 )?PLAN\b/ },
  proof: { name: "Proof" },
  triage: { name: "Triage", old: TRIAGE_RE, lane: ["Triage record", "old Triage comment, newest"] },
  screening: { name: "Screening" },
  prd: { name: "PRD", oldText: oldPrd },
});

/** The writing mode of a record piece. Design and Plan have no template in KINDS
 * (ui/lib/issue-kinds.js): the writer (issuekit-record.js) edits one comment, so `replace`.
 * @param {RecordPiece} kind */
const modeFor = (kind) => (kind === "design" || kind === "plan" ? "replace" : modeOf(kind));

/**
 * The one comment that IS the issue's record of `kind`, or null. Pure: the issue node in.
 * The marked comment of that kind first — by the kind's mode, the rule its writer uses:
 * `replace` → the OLDEST marked (the comment the writer edits), `append` → the NEWEST marked;
 * only when no comment carries the mark, the NEWEST old-shape comment (`## 🔬 ANALYSIS`,
 * `## 📋 PLAN`, `## 🔍 Triage`) for the kinds that have one; for the PRD, a stand-in comment
 * whose body is the old PRD link read from the issue body (`oldPrd`).
 * @param {GhNode} issue @param {RecordPiece} kind @returns {Comment | null}
 */
export function recordOf(issue, kind) {
  const comments = issue.comments ?? [];
  const marked = comments.filter((c) => kindOf(c.body) === kind);
  const pick = modeFor(kind) === "append" ? marked.at(-1) : marked[0];
  if (pick) return pick;
  const { old, oldText } = RECORDS[kind];
  if (old) return comments.filter((c) => old.test(c.body ?? "")).at(-1) ?? null;
  const body = oldText?.(issue) ?? null;
  return body === null ? null : { body };
}

/** The pieces `--piece` prints whole. */
export const PIECES = /** @type {const} */ ([
  "contract",
  "design",
  "plan",
  "proof",
  "triage",
  "screening",
  "prd",
]);

/**
 * The `--piece` flag, checked before any gh call: the piece, or null when the flag is absent.
 * Throws on an unknown piece and on `--piece` with `--digest` or `--lane`.
 * @param {Flags} flags @returns {(typeof PIECES)[number] | null}
 */
export function pieceFlag(flags) {
  if (flags.piece === undefined) return null;
  const piece = str(flags.piece) ?? "";
  const list = PIECES.join("|");
  if (!PIECES.includes(/** @type {any} */ (piece)))
    throw new Error(
      `--piece must be one of: ${list} (got "${piece}"): pass one of them, e.g. issuekit show <#> --piece design.`,
    );
  if (flags.digest !== undefined || flags.lane !== undefined)
    throw new Error(
      `--piece (${list}) prints one piece whole and does not combine with --digest or --lane: drop --digest/--lane, or drop --piece for the digest view.`,
    );
  return /** @type {(typeof PIECES)[number]} */ (piece);
}

/**
 * One piece of the issue, whole, never capped. Pure.
 * contract: `#N <title>` then the body; every other piece: the comment `recordOf` picks, or
 * one line `no <Name> on #N` (`no Design on #N`, `no Proof on #N`, …).
 * @param {GhNode} issue @param {(typeof PIECES)[number]} piece @returns {string}
 */
export function pieceOf(issue, piece) {
  const n = issue.number ?? "?";
  if (piece === "contract") return `#${n} ${issue.title ?? ""}\n${(issue.body ?? "").trimEnd()}`;
  const c = recordOf(issue, piece);
  if (!c) return `no ${RECORDS[piece].name} on #${n}`;
  return (c.body ?? "").trimEnd();
}

/** The attempt marker line, at the START of a line only (a quoted `> <!-- issuekit:attempt`
 * in a kept original text, or one after other text, is not a marker). */
export const ATTEMPT_RE = /^<!--\s*issuekit:attempt\b[^>]*-->/m;

/**
 * The ONE recogniser of an attempt comment, used by the digest, `printAttempts` and the attempt
 * count of issuekit-attempt.js: a comment whose record mark says kind attempt; or, for the old
 * hand-written shape, a comment with NO record mark whose attempt marker stands at the start of
 * a line. A comment marked as another kind (an `original` that quotes an attempt) is never one.
 * @param {unknown} body
 */
export function isAttempt(body) {
  if (typeof body !== "string") return false;
  const k = kindOf(body);
  if (k !== null) return k === "attempt";
  return ATTEMPT_RE.test(body);
}

/** The result of an attempt comment, read from its marker line; null when none.
 * @param {string} body */
export const resultOf = (body) => {
  const m = body.match(/^<!--\s*issuekit:attempt\b[^>]*\bresult=([a-z]+)/m);
  return m?.[1] ?? null;
};

/** The lanes, in pipeline order. `cap` is the per-comment default; analysis is wider because it
 * IS the implement stage's spec (same 8000/2500/4500 the implement skill used by hand). */
export const LANES = /** @type {const} */ ([
  { id: "triage", title: "🔍 TRIAGE", re: TRIAGE_RE, cap: 4000, record: "triage" },
  { id: "analysis", title: "🔬 ANALYSIS", re: ANALYSIS_RE, cap: 8000, record: "design" },
  { id: "review", title: "🔎 REVIEW", re: /(^|\n)## (🔎 )?REVIEW( \([^)\n]*\))? —/, cap: 4000 },
  {
    id: "review",
    title: "🔎 EXTERNAL REVIEW",
    re: /(^|\n)## (🔎 )?(CODEX|INTERNAL) REVIEW/,
    cap: 4000,
  },
  { id: "qa", title: "🧪 QA", re: /(^|\n)## (🧪 )?QA( \([^)\n]*\))? —/, cap: 4000 },
]);

/** The overview (`--digest` with no `--lane`) answers "where is this issue" — labels and each
 * lane's newest verdict HEADER and tail markers — so every lane is capped tighter there. A stage
 * that needs a lane's body asks for that lane and gets the lane's own cap. Measured on a live
 * 5-comment thread: raw dump 37.5k chars, overview ≈ 12k, `--lane analysis` 8.9k. */
const OVERVIEW_CAP = 1500;

/** @typedef {(typeof LANES)[number]["id"] | "attempts" | "all"} LaneId */
export const LANE_IDS = ["all", "triage", "analysis", "review", "qa", "attempts"];

/**
 * Head+tail cap. Long comments keep their opening (the verdict header, the summary) and their
 * ending (the spec fields, the SHA markers) and elide the middle — the elision names how much
 * went and how to get it, so nothing is silently missing.
 * @param {string} body @param {number} cap @param {string} full how to fetch the whole thing */
export function capped(body, cap, full) {
  const b = body.trimEnd();
  if (cap <= 0 || b.length <= cap) return b;
  const head = Math.floor(cap * 0.4);
  const tail = cap - head;
  return `${b.slice(0, head)}\n\n[… ${b.length - cap} chars elided — full: ${full}]\n\n${b.slice(b.length - tail)}`;
}

/** @param {Comment} c */
const who = (c) => `@${c.author?.login ?? "?"}${c.createdAt ? ` ${c.createdAt.slice(0, 10)}` : ""}`;

/** @param {string | null} res */
const attemptFlag = (res) =>
  res === "failed"
    ? "⚠ DO-NOT-RETRY"
    : res === "fixed"
      ? "✅ KNOWN FIX"
      : res === "blocked"
        ? "🚫 BLOCKED"
        : (res ?? "");

/** @typedef {{ issue: GhNode, comments: Comment[], shown: Set<number>, fetch: string, capFor: (n: number) => number }} Ctx */

/** The newest comment of one lane, or its absence — and its index marked as shown. A lane
 * with a `record` (analysis → design, triage → triage) shows the comment `recordOf` picks, so
 * it never disagrees with `--piece`; its header says whether that is the marked record or an
 * old comment.
 * @param {Ctx} x @param {(typeof LANES)[number]} L @returns {string[]} */
function laneBlock(x, L) {
  const idx = x.comments.map((c, i) => (L.re.test(c.body ?? "") ? i : -1)).filter((i) => i >= 0);
  const rec = "record" in L ? L.record : null;
  const c = rec ? recordOf(x.issue, rec) : x.comments[idx.at(-1) ?? -1];
  if (!c) return ["", `── ${L.title} — none ──`];
  x.shown.add(x.comments.indexOf(c));
  const marked = rec !== null && kindOf(c.body) === rec;
  const words = rec ? RECORDS[rec].lane : undefined;
  const what = words ? words[marked ? 0 : 1] : "newest";
  const older = marked ? 0 : idx.length - 1;
  return [
    "",
    `── ${L.title} (${what}, ${who(c)}${older ? `; ${older} older in lane` : ""}) ──`,
    indent(capped(c.body ?? "", x.capFor(L.cap), x.fetch)),
  ];
}

/** Every issuekit attempt, flagged — the tool's own record is never elided from the digest.
 * @param {Ctx} x @returns {string[]} */
function attemptBlocks(x) {
  const attempts = x.comments.map((c, i) => ({ c, i })).filter(({ c }) => isAttempt(c.body));
  const out = ["", `── issuekit attempts (${attempts.length}) ──`];
  for (const { c, i } of attempts) {
    x.shown.add(i);
    out.push(
      `  ${attemptFlag(resultOf(c.body ?? ""))} ${who(c)}`,
      indent(capped(c.body ?? "", x.capFor(3000), x.fetch)),
    );
  }
  return out;
}

/** Which cap applies: none with --full, the override with --cap, else the lane's own — tightened
 * to OVERVIEW_CAP when the whole issue is being overviewed rather than one lane read.
 * @param {string} lane @param {number | null} cap @param {boolean} full @returns {(n: number) => number} */
const capPolicy = (lane, cap, full) => (laneCap) => {
  if (full) return 0;
  if (cap !== null) return cap;
  return lane === "all" ? Math.min(laneCap, OVERVIEW_CAP) : laneCap;
};

/** @param {GhNode} issue */
function headerLines(issue) {
  const labels = (issue.labels ?? [])
    .map((l) => (typeof l === "string" ? l : (l.name ?? "")))
    .filter(Boolean);
  const tag = labels.length ? `  {${labels.join(", ")}}` : "";
  const out = [`#${issue.number ?? "?"} [${issue.state ?? "?"}] ${issue.title ?? ""}${tag}`];
  if (issue.url) out.push(issue.url);
  return out;
}

/**
 * The digest, as text. Pure: the issue node in, the view out.
 * @param {GhNode} issue
 * @param {{ lane?: string, cap?: number | null, full?: boolean }} [opts]
 *   lane: one of LANE_IDS (default "all"); cap: override every lane's cap; full: no caps at all.
 */
export function digestOf(issue, { lane = "all", cap = null, full = false } = {}) {
  /** @type {Ctx} */
  const x = {
    issue,
    comments: issue.comments ?? [],
    shown: new Set(),
    fetch: `gh issue view ${issue.number ?? "?"} --comments`,
    capFor: capPolicy(lane, cap, full),
  };
  const out = headerLines(issue);
  if (lane === "all")
    out.push("", "── body ──", indent(capped(issue.body ?? "", x.capFor(4000), x.fetch)));
  for (const L of LANES) if (lane === "all" || lane === L.id) out.push(...laneBlock(x, L));
  if (lane === "all" || lane === "attempts") out.push(...attemptBlocks(x));
  const elided = x.comments.length - x.shown.size;
  if (elided > 0) {
    const chars = x.comments.reduce(
      (n, c, i) => (x.shown.has(i) ? n : n + (c.body ?? "").length),
      0,
    );
    out.push("", `elided: ${elided} other comment(s), ${chars} chars — full thread: ${x.fetch}`);
  }
  return out.join("\n");
}

// extract and print every issuekit attempt comment verbatim, flagged
/** @param {GhNode} issue @param {{ full?: boolean }} [opts] */
export function printAttempts(issue, { full } = {}) {
  const comments = issue.comments ?? [];
  const attempts = comments.filter((c) => isAttempt(c.body));
  if ((issue.body ?? "").includes("<!-- issuekit:issue")) {
    if (full) {
      console.log("  ── issue body (verbatim) ──");
      console.log(indent(issue.body ?? ""));
    }
  }
  if (!attempts.length) {
    console.log("  (no issuekit attempts logged on this issue)");
    return;
  }
  for (const c of attempts) {
    const res = resultOf(c.body ?? "");
    const flag =
      res === "failed"
        ? "  ⚠ DO-NOT-RETRY ↓"
        : res === "fixed"
          ? "  ✅ KNOWN FIX ↓"
          : res === "blocked"
            ? "  🚫 BLOCKED ↓"
            : "";
    if (flag) console.log(flag);
    console.log(indent((c.body ?? "").trimEnd()));
    console.log("");
  }
}

/** `issuekit show <#> [--piece contract|design|plan|proof|triage|screening|prd | --digest [--lane L] [--cap N] [--full]]`
 * @param {string[]} pos @param {Flags} flags */
export function cmdShow(pos, flags) {
  const piece = pieceFlag(flags);
  maybeSwitchUser(flags, { mutating: false });
  const repo = resolveRepo(flags);
  const num = pos[0];
  if (!num) throw new Error("show needs an issue number");
  const issue = ghNode([
    "issue",
    "view",
    String(num),
    "-R",
    repo,
    "--json",
    "number,title,state,body,labels,comments,url",
  ]);
  if (piece) {
    console.log(pieceOf(issue, piece));
    return;
  }
  if (flags.digest) {
    const lane = str(flags.lane) ?? "all";
    if (!LANE_IDS.includes(lane)) throw new Error(`--lane must be one of: ${LANE_IDS.join("|")}`);
    const capFlag = str(flags.cap);
    const cap = capFlag === undefined ? null : Number(capFlag);
    if (cap !== null && !(cap >= 0)) throw new Error("--cap must be a non-negative number");
    console.log(digestOf(issue, { lane, cap, full: flags.full === true }));
    mark("issue-digest", `digest lane=${lane}`);
    return;
  }
  const labs = (issue.labels ?? []).map((l) => (typeof l === "string" ? l : l.name)).join(", ");
  console.log(
    `#${issue.number} [${issue.state}] ${issue.title}${labs ? `  {${labs}}` : ""}\n${issue.url}`,
  );
  printAttempts(issue, { full: true });
}
