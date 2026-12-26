// The contract's "How far" line, read from an issue body, and the one check Publish needs:
// may this move happen under it? The stop points and their order live in ui/lib/stop-points.js. Pure: no gh, no git, no file access. The caller
// fetches the body and decides whether an issue with no line is checked at all.
// Contract shape: plugin/docs/flow/contract.md. Publish step: plugin/docs/flow/publish.md.

import { STOP_LABELS, STOP_MOVES, landingPoint, stopAllows } from "../../lib/stop-points.js";
import { issueLabel } from "../../lib/issue-ref.js";

/** @typedef {import("../../lib/stop-points.js").StopId} StopId */
/** @typedef {import("../../lib/stop-points.js").StopMove} StopMove */
/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** A stop id (#151); "live" ("go live") is a point of a goLive-ci route (#201), elsewhere routeStop maps it to the route's last point. */
/** @typedef {StopId | "live"} HowFarValue */
/** @typedef {HowFarValue | "none" | "unclear"} HowFar */
/** The stop-point moves, plus the legacy "deploy": the move that lands on `main` (go live),
 * i.e. the move that reaches the route's landing point (stop-points.js landingPoint); the id
 * stays for its callers. */
/** @typedef {StopMove | "deploy"} HowFarMove */

/** Value → the contract's own words, for receipts, so no caller retypes them. */
export const HOW_FAR_LABELS = Object.freeze(
  /** @type {Record<HowFarValue, string>} */ ({ ...STOP_LABELS }),
);

/** Every label (and the legacy synonyms) → its value. @type {Record<string, HowFarValue>} */
const VALUE_WORDS = {
  ...Object.fromEntries(Object.entries(HOW_FAR_LABELS).map(([id, label]) => [label, id])),
  "pr opened": "pr",
  "pull request": "pr",
  pr: "pr",
};

/** The point a route lands on main → the move that reaches it, for the legacy "deploy".
 * @type {Partial<Record<StopId, StopMove>>} */
const MOVE_TO = {
  commit: "commit",
  push: "push",
  pr: "pr",
  merged: "merge",
  "pr-main": "pr-main",
  "merged-main": "merge-main",
};

/** The stop-point move a HowFarMove means under the project's route; undefined for an unknown move.
 * @param {HowFarMove} move @param {WaysOfWorking | null} ways @returns {StopMove | undefined} */
function stopMove(move, ways) {
  if (move !== "deploy") return STOP_MOVES.includes(move) ? move : undefined;
  return MOVE_TO[landingPoint(ways)];
}

/** @param {string} [main] */
const mainRef = (main) => (main ? `\`${main}\`` : "the main branch");

/** Each move in Git terms, for the stop sentence; never the word deploy.
 * @type {Record<HowFarMove, (main?: string) => string>} */
const MOVE_WORDS = {
  commit: () => "a commit",
  push: () => "a push",
  pr: () => "opening a pull request",
  merge: () => "a merge",
  "merge-main": (main) => `a merge into ${mainRef(main)}`,
  "pr-main": (main) => `opening a pull request into ${mainRef(main)}`,
  deploy: (main) => `landing on ${mainRef(main)} (go live)`,
};

// Optional bullet, optional bold around the label (colon inside or outside it), label, colon.
const LABEL_LINE = /^\s*(?:[-*]\s+)?(?:\*\*)?\s*how\s+far\s*(?:\*\*)?\s*:\s*(?:\*\*)?(.*)$/i;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/**
 * The fence state after one line: an opening marker opens, a marker of the same char and at
 * least the same length closes.
 * @param {string} line
 * @param {string} open the open fence marker, "" when outside a fence
 * @returns {string}
 */
function nextFence(line, open) {
  const m = FENCE.exec(line);
  if (!m) return open;
  const marker = m[1] ?? "";
  if (!open) return marker;
  const closes = marker[0] === open[0] && marker.length >= open.length;
  return closes && line.trim() === marker ? "" : open;
}

/**
 * Every readable "How far:" line, outside fenced code blocks: its index among the body's lines
 * (split on \r?\n) and its raw value text. Exported for the adopt card's How far writer
 * (tasks-store.wait.adopt.js withHowFar), so it changes only the lines this reader reads.
 * @param {string} body
 * @returns {{ index: number, value: string }[]}
 */
export function readableLabels(body) {
  /** @type {{ index: number, value: string }[]} */
  const found = [];
  let open = "";
  for (const [index, line] of body.split(/\r?\n/).entries()) {
    const wasOpen = open;
    open = nextFence(line, open);
    if (wasOpen || open) continue;
    const m = LABEL_LINE.exec(line);
    if (m) found.push({ index, value: m[1] ?? "" });
  }
  return found;
}

/**
 * One raw value → its meaning: the text up to the first comma, bold and backticks stripped.
 * @param {string} raw
 * @returns {HowFarValue | "unclear"}
 */
function valueOf(raw) {
  const text = (raw.split(",")[0] ?? "")
    .replace(/\*\*|`/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return Object.hasOwn(VALUE_WORDS, text) ? (VALUE_WORDS[text] ?? "unclear") : "unclear";
}

/**
 * Read the "How far" line of an issue body. Lines inside a fenced code block (``` or ~~~)
 * are NOT read, even when the contract template itself is pasted as a fenced block: a
 * contract written that way reads as "none". Two or more readable lines must agree.
 * @param {unknown} body
 * @returns {HowFar} "none" when no readable line; "unclear" for an unknown value (the
 *   untouched template included) or lines that disagree.
 */
export function readHowFar(body) {
  if (typeof body !== "string") return "none";
  const values = readableLabels(body).map((l) => valueOf(l.value));
  const first = values[0];
  if (first === undefined) return "none";
  return values.every((v) => v === first) ? first : "unclear";
}

/**
 * What the line says, for the stop sentence.
 * @param {string} howFar
 * @returns {string}
 */
function lineSays(howFar) {
  if (howFar === "none") return 'has no "How far" line';
  const label = Object.hasOwn(HOW_FAR_LABELS, howFar)
    ? HOW_FAR_LABELS[/** @type {HowFarValue} */ (howFar)]
    : undefined;
  if (label) return `has "How far: ${label}"`;
  return 'has a "How far" line that cannot be read (an unknown value, or lines that disagree)';
}

/**
 * May this move happen under the issue's "How far" line? Decided by stopAllows on the project's
 * route; "deploy" is the move that reaches the route's last point.
 * @param {HowFar} howFar from readHowFar
 * @param {HowFarMove} move
 * @param {number | string} issue the issue number, with or without "#"
 * @param {string} [main] the project's main branch; absent → `ways.main`, else "the main branch"
 * @param {WaysOfWorking | null} [ways] the project's way of working; absent → the full stop list
 * @returns {string} "" when allowed, else one plain sentence that stops the move
 */
export function howFarStop(howFar, move, issue, main, ways = null) {
  const sm = stopMove(move, ways);
  if (sm && stopAllows(howFar, sm, ways)) return "";
  const ref = issueLabel(String(issue).replace(/^#/, "")); // a repo key `x#12` as it is (#265)
  const words = (MOVE_WORDS[move] ?? MOVE_WORDS.merge)(main ?? ways?.main);
  return (
    `Issue ${ref} ${lineSays(howFar)}, so ${words} is past what the owner allowed: ` +
    `the issue stays at state Ready, not published, and only the owner changes the "How far" line.`
  );
}
