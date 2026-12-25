// The "Framework code" part of the weekly Mac check (#255, slice 2): Claude reviews a fresh copy of
// the framework's main for security holes, read only, with the review prompt and readers of the
// weekly health job (#258, weekly-health.js). The framework is the first hub project of the domain
// "framework"; with none the part is "not checked". The copy is a `git clone --depth 1` of that
// project's origin into a new temp folder (the project itself is never written), Claude runs from a
// second empty folder beside it, and both are deleted after the run, also when it fails. The part
// failed when the clone or Claude failed, or when Claude opened fewer than half of min(80, code
// files) code files: counted from the run record, never from Claude's claim. Every finding text
// stays in the private report; a Mac message holds only the number and the worst severity of the
// new holes. A hole's point is "hole:" + its review key.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import path from "node:path";
import {
  CLAUDE_MS,
  CODE_FILE,
  SEVERITIES,
  checkFinding,
  claudeArgs,
  readRun,
  reviewKey,
} from "../../cli/weekly-health.js";

/** The prefix of a framework hole's point in the Mac check's `known`. */
export const HOLE = "hole:";
/** How many code files the prompt asks Claude to open; the part needs half of them. */
export const ASKED_FILES = 80;
const GIT_MS = 5 * 60 * 1000;

/** @typedef {import("./mac-check.js").Runner} Runner */
/** @typedef {import("../../cli/weekly-health.js").Finding} Finding */
/**
 * The part's result: "none" (no framework project), "failed" (with its cause) or "good".
 * @typedef {{ state: "none" | "failed" | "good", cause: string, opened: number, codeFiles: number, findings: Finding[] }} CodePart */

/** The folder of the hub's first project of the domain "framework", or null.
 * @param {{ domain: string | null, project: string }[]} rows @returns {string | null} */
export function frameworkDir(rows) {
  return rows.find((r) => r.domain === "framework")?.project ?? null;
}

/** @param {string} cause @param {number} [opened] @param {number} [codeFiles] @returns {CodePart} */
const failedPart = (cause, opened = 0, codeFiles = 0) => ({
  state: "failed",
  cause,
  opened,
  codeFiles,
  findings: [],
});

/** One run's stdout when it ended with exit 0, else null. @param {import("./mac-check.js").RunResult} r */
const okOut = (r) => (r.code === 0 && !r.timedOut ? r.stdout : null);

/**
 * Clone the framework's main, let Claude review the copy, read the run. The temp folder is removed
 * in every case.
 * @param {{ run: Runner, env: Record<string, string>, tmp: string, signal: AbortSignal, project: string | null }} o
 * @returns {Promise<CodePart>} */
export async function codeReview({ run, env, tmp, signal, project }) {
  if (!project) return { state: "none", cause: "", opened: 0, codeFiles: 0, findings: [] };
  const base = realpathSync(mkdtempSync(path.join(tmp, "xenomoon-framework-")));
  const copy = path.join(base, "copy");
  const cwd = path.join(base, "work");
  try {
    mkdirSync(cwd);
    /** @param {string[]} args */
    const git = (args) => run({ command: "git", args, cwd, env, limitMs: GIT_MS, signal });
    const url = okOut(await git(["-C", project, "remote", "get-url", "origin"]))?.trim();
    if (!url) return failedPart("the framework project has no origin");
    const cloned = await git(["clone", "--depth", "1", "--branch", "main", "--", url, copy]);
    const listed = okOut(cloned) === null ? null : okOut(await git(["-C", copy, "ls-files", "-z"]));
    if (listed === null) return failedPart("the copy of main could not be made");
    const files = listed.split("\0").filter(Boolean);
    const codeFiles = files.filter((f) => CODE_FILE.test(f));
    const args = claudeArgs(copy);
    const r = await run({ command: "claude", args, cwd, env, limitMs: CLAUDE_MS, signal });
    const err = r.timedOut ? { error: "time limit" } : {};
    const review = readRun({ code: r.code, stdout: r.stdout, ...err }, copy, codeFiles);
    if (!review.ok) return failedPart(review.reason, review.opened, codeFiles.length);
    const need = Math.min(ASKED_FILES, codeFiles.length) / 2;
    if (review.opened < need)
      return failedPart(
        `Claude opened fewer than ${need} code files`,
        review.opened,
        codeFiles.length,
      );
    const inGit = new Set(files);
    /** @param {string} rel */
    const readFile = (rel) => {
      try {
        return readFileSync(path.join(copy, rel), "utf8");
      } catch {
        return "";
      }
    };
    const findings = review.findings.map((f) => checkFinding(f, inGit, readFile));
    return {
      state: "good",
      cause: "",
      opened: review.opened,
      codeFiles: codeFiles.length,
      findings,
    };
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

/** The points of the part's new holes (none unless the part is good), each once.
 * @param {CodePart} part @param {string[]} known @returns {string[]} */
export function newHoles(part, known) {
  if (part.state !== "good") return [];
  const keys = part.findings.map((f) => HOLE + reviewKey(f));
  return [...new Set(keys.filter((k) => !known.includes(k)))];
}

/** The worst severity among the findings whose point is in `holes`.
 * @param {CodePart} part @param {string[]} holes @returns {string} */
function worstOf(part, holes) {
  const sevs = part.findings
    .filter((f) => holes.includes(HOLE + reviewKey(f)))
    .map((f) => f.severity);
  return SEVERITIES.find((s) => sevs.includes(s)) ?? "low";
}

/** The Mac message of new holes: their number and the worst severity, fixed words otherwise.
 * @param {CodePart} part @param {string[]} holes @returns {{ title: string, body: string }} */
export function holesMessage(part, holes) {
  const n = holes.length;
  return {
    title: `Framework code: ${n} new ${n === 1 ? "hole" : "holes"}, worst: ${worstOf(part, holes)}`,
    body: "Read the report on the hub page.",
  };
}

/** The round's result with the part: its cause and its report part join the fixed checks' ones.
 * @param {{ parts: string[], causes: string[] }} result @param {CodePart} part @param {string[]} holes
 * @returns {{ good: boolean, parts: string[], causes: string[] }} */
export function withCode(result, part, holes) {
  const failed = part.state === "failed" ? [`framework code: ${part.cause}`] : [];
  const causes = [...result.causes, ...failed];
  return { good: causes.length === 0, parts: [...result.parts, codeReport(part, holes)], causes };
}

/** Tell the new holes in one message; the holes whose message was shown (none when it was not).
 * @param {CodePart} part @param {string[]} holes @param {import("./mac-check.js").Announce} announce
 * @returns {Promise<string[]>} */
export async function tellHoles(part, holes, announce) {
  return holes.length > 0 && (await announce(holesMessage(part, holes))) ? holes : [];
}

/** The view's count of new holes, only when the part was checked and good.
 * @param {CodePart} part @param {string[]} holes @returns {{ code?: number }} */
export const codeView = (part, holes) => (part.state === "good" ? { code: holes.length } : {});

/** The part's words in the report: its result and, when good, every finding in full.
 * @param {CodePart} part @param {string[]} holes @returns {string} */
export function codeReport(part, holes) {
  if (part.state === "none")
    return "=== Framework code ===\nFramework code: not checked (no hub project of the domain framework)\n";
  const opened = `Claude opened ${part.opened} of ${part.codeFiles} code files.`;
  if (part.state === "failed")
    return `=== Framework code ===\nFramework code: failed (${part.cause})\n${opened}\n`;
  const result = holes.length ? holesMessage(part, holes).title : "Framework code: no new holes";
  const lines = part.findings.map((f, i) => {
    const isNew = holes.includes(HOLE + reviewKey(f)) ? " (new)" : "";
    const where = `${f.file}${f.line ? `:${f.line}` : ""} ${f.func || "-"}`;
    return `${i + 1}. ${f.severity} · ${f.kind}${isNew} · ${where}\n   title: ${f.title}\n   why: ${f.why}\n   fix: ${f.fix}`;
  });
  return `=== Framework code ===\n${result}\n${opened}\nFindings: ${part.findings.length}\n${lines.join("\n")}\n`;
}
