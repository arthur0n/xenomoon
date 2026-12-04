// mcp__ui__research_check (#119): the fact-checker's per-claim verdicts go in; code appends the
// Verification section to the UNVERIFIED research file and decides, alone, whether the answer may
// be used. The caller gets back only the count line and the verdict line, never the file body.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { appendFileSync, existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { PROJECT_DIR } from "../core/config.js";
import { ANSWER_HEADING, UNVERIFIED_LINE, isHeadingLine } from "./hermes-delivery.js";

/** @typedef {"verified" | "not found" | "differs"} Verdict */
/** @typedef {{ claim: string, url?: string, verdict: Verdict, note?: string }} Check */
/** @typedef {{ content: { type: "text", text: string }[], isError?: true }} Result */

export const VERDICTS = /** @type {const} */ (["verified", "not found", "differs"]);
const SECTION = "## Verification";

/** @param {string} text @returns {Result} */
const fail = (text) => ({ content: [{ type: "text", text }], isError: true });

/** Usable only with at least one claim and at most one third of them `not found` or `differs`.
 * @param {Check[]} checks @returns {{ usable: true } | { usable: false, reason: string }} */
export function decideUsable(checks) {
  if (checks.length === 0) return { usable: false, reason: "no claims" };
  const bad = checks.filter((c) => c.verdict !== "verified").length;
  if (bad * 3 <= checks.length) return { usable: true };
  return {
    usable: false,
    reason: `${bad} of ${checks.length} claims not found or differ (more than one third)`,
  };
}

/** One line of text: every run of whitespace, newlines included, becomes one space.
 * @param {string} s */
const flat = (s) => s.replace(/\s+/g, " ").trim();

/** The count line and the verdict line. @param {Check[]} checks @returns {[string, string]} */
export function summaryLines(checks) {
  const n = (/** @type {Verdict} */ v) => checks.filter((c) => c.verdict === v).length;
  const count = `Verified ${n("verified")}/${checks.length} · not found ${n("not found")} · differs ${n("differs")}`;
  const d = decideUsable(checks);
  return [count, d.usable ? "USABLE" : `NOT USABLE: ${d.reason}`];
}

/** The Verification section appended to a research file. @param {Check[]} checks @returns {string} */
export function verificationSection(checks) {
  const lines = checks.map(
    (c) =>
      `- ${c.verdict} — ${flat(c.claim)} — ${flat(c.url ?? "") || "no source URL"}` +
      (c.note ? ` — ${flat(c.note)}` : ""),
  );
  return `\n${SECTION}\n\n${[...lines, "", ...summaryLines(checks)].join("\n")}\n`;
}

/** Why a check list is malformed, or null when every check is well-formed.
 * @param {unknown} checks @returns {string | null} */
export function malformedCheck(checks) {
  if (!Array.isArray(checks)) return "checks must be a list";
  const list = /** @type {unknown[]} */ (checks);
  for (const [i, c] of list.entries()) {
    const why = malformedOne(c);
    if (why) return `check ${i + 1}: ${why}`;
  }
  return duplicateClaim(/** @type {Check[]} */ (list));
}

/** A claim's comparison key: lower case, single spaces, and without punctuation at its very end
 * (`.,;:!?`); punctuation inside the claim (`1.5`, `-5`, `m/s`) stays. @param {string} claim */
const claimKey = (claim) =>
  flat(
    flat(claim)
      .toLowerCase()
      .replace(/[.,;:!?]+$/, ""),
  );

/** Why the list repeats a claim (same `claimKey`: case, whitespace and end punctuation aside), or
 * null: a repeated claim would dilute the not-found ratio. @param {Check[]} checks
 * @returns {string | null} */
function duplicateClaim(checks) {
  const seen = new Set();
  for (const c of checks) {
    const key = claimKey(c.claim);
    if (seen.has(key)) return `claim "${flat(c.claim)}" is listed more than once`;
    seen.add(key);
  }
  return null;
}

/** A URL for comparison: without its `#fragment`, then without one trailing "/".
 * @param {string} url */
const urlKey = (url) => url.replace(/#.*$/, "").replace(/\/$/, "");

/** Does the answer cite `url` as a whole address? Its key must stand where the character before
 * is not a letter, digit or `/:.-_`, and after it (past an optional `/` and `#fragment`) come only
 * closing marks `)>]"'.,;` before whitespace or the end. @param {string} answer @param {string} url */
function cites(answer, url) {
  const key = urlKey(url).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}/:._-])${key}/?(?:#\\S*)?[)>\\]"'.,;]*(?=\\s|$)`, "u").test(
    answer,
  );
}

/** Why a check cites a url the research file's answer part (after the ANSWER_HEADING line) does
 * not cite (whole URL, not substring), or null: a check may only cite a source the answer gave.
 * @param {Check[]} checks @param {string} body @returns {string | null} */
export function foreignUrl(checks, body) {
  const at = body.indexOf(`\n${ANSWER_HEADING}\n`);
  const answer = at < 0 ? "" : body.slice(at);
  for (const c of checks) {
    const url = (c.url ?? "").trim();
    if (url && !cites(answer, url)) return `url ${url} is not in the research file`;
  }
  return null;
}

/** Why a check's url is malformed, or null: an http(s) URL, or none at all for "not found" only.
 * @param {unknown} raw @param {unknown} verdict @returns {string | null} */
function malformedUrl(raw, verdict) {
  if (raw !== undefined && typeof raw !== "string") return "url must be text";
  const url = typeof raw === "string" ? raw.trim() : "";
  if (url ? /^https?:\/\/\S+$/.test(url) : verdict === "not found") return null;
  return 'url must be an http(s) URL (only "not found" may have none)';
}

/** Why one check is malformed, or null. @param {unknown} raw @returns {string | null} */
function malformedOne(raw) {
  if (!raw || typeof raw !== "object") return "not an object";
  const c = /** @type {Record<string, unknown>} */ (raw);
  if (typeof c.claim !== "string" || !c.claim.trim()) return "claim is empty";
  if (!VERDICTS.some((v) => v === c.verdict))
    return `verdict must be one of ${VERDICTS.join(", ")}`;
  const badUrl = malformedUrl(c.url, c.verdict);
  if (badUrl) return badUrl;
  if (c.note !== undefined && typeof c.note !== "string") return "note must be text";
  if (c.verdict === "differs" && !(typeof c.note === "string" && c.note.trim()))
    return 'a "differs" verdict needs a note saying what the page really says';
  return null;
}

/** Is `child` strictly inside `dir`? @param {string} dir @param {string} child */
const inside = (dir, child) => {
  const rel = path.relative(dir, child);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
};

/** The research file's real path, or why it is refused. Checked lexically first (`..`, an
 * absolute path elsewhere), then again after symlinks resolve, against the CANONICAL project's
 * .xenomoon/research/ (a symlinked .xenomoon or research folder cannot move the root).
 * @param {string} file @param {string} projectDir @returns {{ file: string } | { error: string }} */
export function resolveResearchFile(file, projectDir) {
  const dir = path.resolve(projectDir, ".xenomoon", "research");
  const target = path.resolve(dir, file);
  const outside = { error: `file must be inside ${dir}` };
  if (!inside(dir, target)) return outside;
  if (!existsSync(target)) return { error: `file does not exist: ${target}` };
  const real = realpathSync(target);
  if (!inside(path.join(realpathSync(projectDir), ".xenomoon", "research"), real)) return outside;
  return { file: real };
}

/** Validate, append the Verification section, return the two summary lines. Writes nothing on
 * any refusal. @param {{ file: string, checks: unknown }} input @param {string} projectDir
 * @returns {Result} */
export function runResearchCheck(input, projectDir) {
  const bad = malformedCheck(input.checks);
  if (bad) return fail(`research_check refused: ${bad}. Nothing was written.`);
  const checks = /** @type {Check[]} */ (input.checks);
  const r = resolveResearchFile(String(input.file ?? ""), projectDir);
  if ("error" in r) return fail(`research_check refused: ${r.error}. Nothing was written.`);
  const body = readFileSync(r.file, "utf8");
  if (!body.startsWith(UNVERIFIED_LINE))
    return fail(
      `research_check refused: the file does not start with "${UNVERIFIED_LINE}". Nothing was written.`,
    );
  if (body.split("\n").some((l) => isHeadingLine(l) && l === SECTION))
    return fail(
      "research_check refused: the file already has a Verification section (one check per file). Nothing was written.",
    );
  const foreign = foreignUrl(checks, body);
  if (foreign) return fail(`research_check refused: ${foreign}. Nothing was written.`);
  appendFileSync(r.file, verificationSection(checks), "utf8");
  return { content: [{ type: "text", text: summaryLines(checks).join("\n") }] };
}

/** @param {string} [projectDir] */
export function makeResearchCheckTool(projectDir = PROJECT_DIR) {
  return tool(
    "research_check",
    "Record the fact-check of one UNVERIFIED research file under .xenomoon/research/. Give the " +
      "file path and one check per claim: { claim, url?, verdict, note? } with verdict exactly " +
      '"verified", "not found" or "differs" (note required for "differs": what the page really ' +
      'says; url may be left out only for "not found", when the claim had no source). ' +
      "Code appends the Verification section and decides USABLE or NOT USABLE; you get " +
      "back only the count line and that verdict. One check per file.",
    {
      file: z.string().describe("Path of the research file, inside .xenomoon/research/"),
      checks: z.array(
        z.object({
          claim: z.string(),
          url: z.string().optional(),
          verdict: z.enum(VERDICTS),
          note: z.string().optional(),
        }),
      ),
    },
    async (input) => runResearchCheck(input, projectDir),
  );
}
