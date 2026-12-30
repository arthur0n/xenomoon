// The weekly card (#326): one card per weekly run on the project's board, one tick box per new
// finding, one button. Shared by the hub (which makes it), the project server (which takes it and
// files the ticked findings) and the page (which draws it). A finding shows only what its issue's
// title shows: its number in the run and its severity; its text stays in the private report.
import { TITLE_MAX } from "./issue-title.js";

/** The button when nothing is ticked. */
export const CLOSE_LABEL = "Close, file nothing";
/** The card's line when its issues would go to a public repo: nothing can be filed. */
export const NO_FINDINGS_REPO = "Nothing can be filed: a private repo for findings is not set.";

/** A finding on a card. A hole: its number in the report and its severity, never more. Only on a
 * private project's card: an open Dependabot alert (`n` its alert number) or an old package
 * (`n` its place on the card, `name` its npm name).
 * @typedef {{ n: number, severity: string, kind: "hole" } | { n: number, kind: "alert" } | { n: number, kind: "package", name: string }} CardFinding */
/** The card the hub hands to a project server: `run` the run's day (YYYY-MM-DD), `report` where
 * the dated private report is (a path under ~), `findings` the new findings of the run.
 * @typedef {{ id: string, run: string, report: string, findings: CardFinding[] }} WeeklyCard */

/** A finding's identity on its card: its kind and its number (a hole, an alert) or its name (an
 * old package), e.g. "hole 1", "alert 1", "package @acme/x". Ticks, the card's filed issues and
 * the private filings all name a finding by it. @param {CardFinding} f @returns {string} */
export const findingId = (f) => (f.kind === "package" ? `package ${f.name}` : `${f.kind} ${f.n}`);

/** The title of the issue a finding would make, at most TITLE_MAX letters (issuekit's limit). A
 * hole: its number, the run's day and the severity only. An alert: its number; an old package: its
 * name, cut with "…" when the title would be too long (the whole name is in the issue's body). Such
 * an issue is filed only in a private repo (weekly-card.run.js).
 * @param {string} run @param {CardFinding} f @returns {string} */
export function findingTitle(run, f) {
  const tail = ` of the weekly review of ${run}`;
  if (f.kind === "alert") return `Dependabot alert ${f.n}${tail}`;
  if (f.kind === "hole") return `Security hole ${f.n}${tail} (${f.severity})`;
  const room = TITLE_MAX - [...`Old package ${tail}`].length;
  const name = [...f.name].length > room ? `${[...f.name].slice(0, room - 1).join("")}…` : f.name;
  return `Old package ${name}${tail}`;
}

/** "File 1 issue" / "File N issues". @param {number} count @returns {string} */
export const fileLabel = (count) => `File ${count} ${count === 1 ? "issue" : "issues"}`;

/** The answer the button sends for the ticked findings (their ids, findingId).
 * @param {string[]} ticked @returns {string} */
export const fileAnswer = (ticked) =>
  ticked.length ? `${fileLabel(ticked.length)}: ${ticked.join(", ")}` : CLOSE_LABEL;

/** One finding id as an answer writes it. */
const TICK_ID = /^(?:hole \d+|alert \d+|package \S+)$/;

/** The ticked finding ids of a file answer, or null when `answer` is not one.
 * @param {string} answer @returns {string[] | null} */
export function tickedOf(answer) {
  const m = /^File (\d+) issues?: (.+)$/.exec(answer);
  if (!m) return null;
  const ids = (m[2] ?? "").split(", ");
  if (!ids.every((id) => TICK_ID.test(id))) return null;
  return ids.length === Number(m[1]) && new Set(ids).size === ids.length ? ids : null;
}

/** The most findings one card takes. */
export const MAX_FINDINGS = 200;
/** The source words of a weekly card: the framework review, the owner's test card, a private
 * project's weekly report. The hub makes its card ids only from these. */
export const SOURCE = Object.freeze({ framework: "framework", test: "test", project: "project" });
/** Every source word a card id may carry. @type {readonly string[]} */
export const CARD_SOURCES = Object.freeze(Object.values(SOURCE));
/** The project's code: a fixed-length hex code of its folder (never its name). */
export const PROJECT_CODE = /^[0-9a-f]{12}$/;
/** The card's id as the hub makes it: the run's time, its source, its project's code. */
const CARD_ID = /^weekly-(\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z)-([a-z]{1,20})-([0-9a-f]{12})$/;

/** The id's parts rebuilt into a clean id, or null when it is not one the hub makes.
 * @param {unknown} id @returns {{ id: string, source: string, code: string } | null} */
export function cardIdParts(id) {
  const m = typeof id === "string" ? CARD_ID.exec(id) : null;
  const source = CARD_SOURCES.find((s) => s === m?.[2]);
  const [stamp, code] = [m?.[1], m?.[3]];
  return stamp && source && code ? { id: `weekly-${stamp}-${source}-${code}`, source, code } : null; // prettier-ignore
}

/** An npm package name (scoped or not), at most 214 letters. */
const NPM_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/;
export const isPackageName = (/** @type {unknown} */ s) =>
  typeof s === "string" && s.length <= 214 && NPM_NAME.test(s);
const RUN_DAY = /^\d{4}-\d\d-\d\d$/;
/** The one place a dated report can be: the Mac check's folder, a report-<time>.txt name. */
const REPORT = /^~\/\.xenomoon\/mac-check\/report-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z(?:-\d{1,4})?\.txt$/; // prettier-ignore

/** Has `x` exactly the keys `keys`? @param {unknown} x @param {string[]} keys
 * @returns {x is Record<string, unknown>} */
const exactKeys = (x, keys) =>
  !!x &&
  typeof x === "object" &&
  !Array.isArray(x) &&
  Object.keys(x).length === keys.length &&
  keys.every((k) => Object.hasOwn(x, k));

/** A fresh finding from the allowed values, or null. An alert or a package only when `project`.
 * @param {unknown} f @param {readonly string[]} severities @param {boolean} project
 * @returns {CardFinding | null} */
function cleanFinding(f, severities, project) {
  const n = /** @type {{ n?: unknown } | null} */ (f)?.n;
  if (!Number.isSafeInteger(n) || Number(n) < 1) return null;
  if (project && exactKeys(f, ["n", "kind"]) && f.kind === "alert")
    return { n: Number(n), kind: "alert" };
  if (project && exactKeys(f, ["n", "kind", "name"]) && f.kind === "package")
    return isPackageName(f.name) ? { n: Number(n), kind: "package", name: String(f.name) } : null;
  if (!exactKeys(f, ["n", "severity", "kind"]) || f.kind !== "hole") return null;
  const sev = severities.find((s) => s === f.severity);
  return sev ? { n: Number(n), severity: sev, kind: "hole" } : null;
}

/**
 * A fresh card built only from the allowed values of `c` (#326): id, run day, report place and
 * findings (number, one of `severities`). Null when anything else is there, a value is not allowed,
 * a finding repeats (the same findingId: a hole and an alert may share a number), or there are no
 * findings or more than MAX_FINDINGS.
 * @param {unknown} c @param {readonly string[]} severities @returns {WeeklyCard | null} */
export function cleanCard(c, severities) {
  if (!exactKeys(c, ["id", "run", "report", "findings"])) return null;
  const { run, report, findings } = c;
  const parts = cardIdParts(c.id);
  if (!parts) return null;
  if (typeof run !== "string" || !RUN_DAY.test(run)) return null;
  if (typeof report !== "string" || !REPORT.test(report)) return null;
  if (!Array.isArray(findings) || !findings.length || findings.length > MAX_FINDINGS) return null;
  const project = parts.source === SOURCE.project;
  const clean = findings.map((f) => cleanFinding(f, severities, project));
  if (clean.some((f) => f === null)) return null;
  const found = /** @type {CardFinding[]} */ (clean);
  if (new Set(found.map(findingId)).size !== found.length) return null;
  return { id: parts.id, run, report, findings: found };
}
