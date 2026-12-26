// The Publish re-check (#162): after a Publish fix round the pull-request review reads only the fix
// (the reviewed head to the new head) and the callers of what it changed, with the earlier findings.
// Codex answers one line per earlier id (closed or open) and any new finding; mergeRecheck turns
// that into what is open now: an earlier open finding keeps its id and severity, a new one gets a
// new id. A missing or unknown id is an error, never a pass. This file must not import codex-tool.js.
import { findOpenFlow } from "../features/tasks/flow-task.js";
import { readTasks } from "../features/tasks/tasks-store.js";
import { rejectionStands } from "../features/tasks/tasks-store.review.js";
import { isFindingHeading, parseDesignFindings } from "../integrations/codex/design-findings.js";

/** @typedef {import("../../lib/types.js").DesignFinding} DesignFinding */
/** @typedef {import("../../lib/types.js").ReviewFinding} ReviewFinding */
/** @typedef {import("../../lib/types.js").SentToFix} SentToFix */
/** A re-check: the head the earlier review judged, the findings it asks about again (`earlier`)
 * and the rejected ones that stand (`rejected`, not asked, carried forward with their rejection).
 * @typedef {{ from: string, earlier: ReviewFinding[], rejected: ReviewFinding[] }} Recheck */
/** What a readable re-check leaves open: earlier open + new, their text and counts; `findings`
 * also carries the rejected findings that stand, with their rejection (not counted). `warning`:
 * Codex's TOTAL line disagreed with its new finding blocks (#214: the blocks are the count); kept
 * here because `text` carries a TOTAL line made from the blocks.
 * @typedef {{ findings: ReviewFinding[], text: string, counts: { p0: number, p1: number, p2: number, p3: number }, warning?: string }} RecheckSet */

const SHA_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const DISPOSITION = /^(?:[-*]\s+)?EARLIER\s+(F\d+)\s*:\s*(closed|open)\s*\.?$/i;
const ANY_DISPOSITION = /^(?:[-*]\s+)?EARLIER\b/i;

/** `sent` when it was made from a review of `repo` (#198; both without a repo is the same), else
 * undefined: a review in another repo is a full review, never a re-check of it.
 * @param {SentToFix | undefined} sent @param {string} [repo] @returns {SentToFix | undefined} */
export const sentToFixFor = (sent, repo) => (sent && sent.repo === repo ? sent : undefined);

/** The issue's `sentToFix` for a review in `repo` (sentToFixFor), read from the board as
 * publish-tool.js reads the flow. @param {string | number} issue @param {string} [repo]
 * @returns {SentToFix | undefined} */
export const readSentToFix = (issue, repo) => sentToFixFor(findOpenFlow(readTasks(), String(issue))?.flow?.sentToFix, repo); // prettier-ignore

/** A re-check's findings with their ids, for the review the flow task keeps ({} after a
 * whole-diff review: writeReview reads them from the text). @param {{ kept?: RecheckSet }} out
 * @returns {{ findings?: ReviewFinding[] }} */
export const keptFindings = (out) => (out.kept ? { findings: out.kept.findings } : {});

const FINDING_ID = /^F\d+$/;
/** `sent.list` when every entry (board JSON) is a finding with an id, severity and text; else null.
 * @param {ReviewFinding[] | undefined} list @returns {ReviewFinding[] | null} */
function listOf(list) {
  if (!Array.isArray(list) || !list.length) return null;
  /** @param {Partial<ReviewFinding> | null} f */
  const good = (f) => FINDING_ID.test(String(f?.id)) && /^P[0-3]$/.test(String(f?.severity)) && typeof f?.text === "string"; // prettier-ignore
  return list.every(good) ? list : null;
}

/** The re-check of the review at `head`, or {} (a whole-diff review): only when `sent` names
 * another commit and its findings can be read: `sent.list` (their saved ids and rejections), else
 * its text (the same parser as writeReview, so the ids are the same). The rejected findings that
 * stand are not asked again. @param {SentToFix | undefined} sent @param {string} head
 * @returns {{ recheck?: Recheck }} */
export function recheckPin(sent, head) {
  const from = typeof sent?.head === "string" ? sent.head.toLowerCase() : "";
  if (!SHA_RE.test(from) || from === head || typeof sent?.findings !== "string") return {};
  const list = listOf(sent.list);
  const r = list ? { findings: list } : parseDesignFindings(sent.findings);
  if ("error" in r) return {};
  const earlier = r.findings.filter((f) => !rejectionStands(f)).map(({ id, severity, title, text }) => ({ id, severity, title, text })); // prettier-ignore
  return { recheck: { from, earlier, rejected: r.findings.filter(rejectionStands) } };
}

/** The re-check's scope, for the audit rubric's `only`. @param {string} head @param {Recheck} rc */
export const recheckScope = (head, rc) =>
  `the fix since the last review, \`git diff ${rc.from}..${head}\`, and the callers of what it ` +
  `changed, judged at the head commit ${head}`;

/** The prompt lines that carry the earlier findings and ask for their dispositions.
 * @param {Recheck} rc @returns {string[]} */
export function recheckLines(rc) {
  return [
    `Earlier findings. A review of commit ${rc.from} found these; the scope above is the fix made since.`,
    "Before any `## ` finding block, write exactly one line per earlier finding:",
    "`EARLIER <id>: closed` when the head commit closes it, `EARLIER <id>: open` when it does not.",
    "Then report only NEW findings the fix caused, as finding blocks; do not repeat an earlier " +
      "finding as a block. The TOTAL line counts only the new findings.",
    ...rc.earlier.flatMap((f) => ["", `Earlier finding ${f.id}:`, f.text]),
    ...(rc.rejected.length
      ? ["", `Rejected earlier, with evidence: ${rc.rejected.map((f) => `${f.id} (${f.title})`).join(", ")}. ` + // prettier-ignore
          "Write no EARLIER line for them and do not report them again, unless the fix changed the code they point at."] // prettier-ignore
      : []),
  ];
}

/** Each disposition line before the first finding block, by id; an error for an unknown id, a
 * line that names no id or two answers for one id. @param {string[]} pre @param {Set<string>} ids
 * @returns {{ said: Map<string, string> } | { error: string }} */
function dispositions(pre, ids) {
  /** @type {Map<string, string>} */
  const said = new Map();
  for (const raw of pre) {
    const l = raw.trim();
    if (!ANY_DISPOSITION.test(l)) continue;
    const m = DISPOSITION.exec(l);
    const id = m?.[1]?.toUpperCase() ?? "";
    if (!m || !ids.has(id)) return { error: `"${l}" names no earlier finding (${[...ids].join(", ") || "none"})` }; // prettier-ignore
    const v = (m[2] ?? "").toLowerCase();
    if (said.has(id) && said.get(id) !== v) return { error: `${id} is answered both closed and open` }; // prettier-ignore
    said.set(id, v);
  }
  return { said };
}

/** The re-check answer as what is open now: the new findings read by the one findings parser,
 * one disposition per earlier id, then earlier open ones (their id and severity) and new ones
 * under ids after the highest earlier id; the rejected findings that stand are kept as they were
 * and not counted (not in `counts` nor `text`). @param {string} prose @param {Recheck} rc
 * @returns {RecheckSet | { error: string }} */
export function mergeRecheck(prose, rc) {
  const parsed = parseDesignFindings(prose);
  if ("error" in parsed) return parsed;
  const lines = prose.replace(/\r\n?/g, "\n").split("\n");
  // EARLIER lines are read up to the first finding, past any extra `## ` section (#275).
  const first = lines.findIndex((l) => isFindingHeading(l) || /^TOTAL:/.test(l.trim()));
  const d = dispositions(lines.slice(0, first), new Set(rc.earlier.map((f) => f.id)));
  if ("error" in d) return d;
  const missing = rc.earlier.filter((f) => !d.said.has(f.id)).map((f) => f.id);
  if (missing.length) return { error: `no line EARLIER <id>: closed|open for ${missing.join(", ")}` }; // prettier-ignore
  const top = Math.max(0, ...[...rc.earlier, ...rc.rejected].map((f) => Number(f.id.slice(1)) || 0)); // prettier-ignore
  const added = parsed.findings.map((f, i) => ({ ...f, id: `F${top + i + 1}` }));
  const open = rc.earlier.filter((f) => d.said.get(f.id) === "open");
  const findings = [...open, ...added].map(({ id, severity, title, text }) => ({ id, severity, title, text })); // prettier-ignore
  const n = (/** @type {string} */ s) => findings.filter((f) => f.severity === s).length;
  const counts = { p0: n("P0"), p1: n("P1"), p2: n("P2"), p3: n("P3") };
  const total = `TOTAL: ${findings.length} findings (${counts.p0} P0, ${counts.p1} P1, ${counts.p2} P2, ${counts.p3} P3)`; // prettier-ignore
  const text = [...findings.map((f) => f.text), total].join("\n\n");
  // The rejected ones that stand ride along with their rejection (same id), counted nowhere and
  // marked `carried`, so rejectionsClear and the FINDINGS answer tell them from this review's own.
  const carried = structuredClone(rc.rejected).map((f) => ({ ...f, carried: /** @type {const} */ (true) })); // prettier-ignore
  const warning = parsed.warning ? { warning: parsed.warning } : {};
  return { findings: [...findings, ...carried], counts, text, ...warning };
}
