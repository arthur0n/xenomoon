// The "Framework code" part of the weekly Mac check (#255, slice 2): Claude reviews a fresh copy of
// the framework's main for security holes, read only, with the review prompt and readers of the
// weekly health job (#258, weekly-health.js). The framework is the first hub project of the domain
// "framework"; with none the part is "not checked". The copy is a `git clone --depth 1` of that
// project's origin into a new temp folder (the project itself is never written), Claude runs from a
// second empty folder beside it, and both are deleted after the run, also when it fails.
// The review runs in parts, one Claude run per area of the code (AREAS, fixed here); together they
// ask for about ASKED_FILES code files. A finished part's holes are always kept, with the number of
// code files it opened (counted from the run record, never from Claude's claim); a failed part does
// not discard the others. The part "Framework code" failed when the clone failed or no area
// finished. Every finding text stays in the private report; a Mac message holds only the number and
// the worst severity of the new holes and how many areas finished. A hole's point is "hole:" + its
// review key (kind, file, function: the severity is not part of it).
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
/** How many code files the areas ask Claude to open together. */
export const ASKED_FILES = 80;
/** The areas of the review, in order; a code file belongs to the first area whose folder holds it.
 * The last area (no folders) is every code file of no area before it. */
export const AREAS = Object.freeze([
  { name: "server core", folders: ["ui/server/core/", "ui/server/start/", "ui/lib/"] },
  { name: "server features", folders: ["ui/server/features/", "ui/server/agents/"] },
  {
    name: "server tools",
    folders: ["ui/server/integrations/", "ui/server/mcp-tools/", "ui/server/cli/"],
  },
  { name: "web app", folders: ["ui/app/"] },
  { name: "plugin and domains", folders: ["plugin/", "domains/"] },
  { name: "the rest", folders: [] },
]);
/** How many code files one area's run asks Claude to open. */
export const AREA_FILES = Math.ceil(ASKED_FILES / AREAS.length);
const GIT_MS = 5 * 60 * 1000;

/** @typedef {import("./mac-check.js").Runner} Runner */
/** @typedef {import("../../cli/weekly-health.js").Finding} Finding */
/** One area's run: finished or not (with why), the code files it opened and has.
 * @typedef {{ name: string, ok: boolean, reason: string, opened: number, codeFiles: number }} AreaRun */
/**
 * The part's result: "none" (no framework project), "failed" (with its cause) or "good" (at least
 * one area finished; `cause` names the areas that failed, "" when none did).
 * @typedef {{ state: "none" | "failed" | "good", cause: string, codeFiles: number, areas: AreaRun[], findings: Finding[] }} CodePart */

/** The folder of the hub's first project of the domain "framework", or null.
 * @param {{ domain: string | null, project: string }[]} rows @returns {string | null} */
export function frameworkDir(rows) {
  return rows.find((r) => r.domain === "framework")?.project ?? null;
}

/** The areas that hold code files, each with its files and the sentence that scopes its run.
 * @param {string[]} codeFiles @returns {{ name: string, files: string[], part: string }[]} */
export function areaFiles(codeFiles) {
  const all = AREAS.flatMap((a) => a.folders);
  /** @param {string} f @param {string[]} folders */
  const under = (f, folders) => folders.some((d) => f.startsWith(d));
  /** @type {Set<string>} */
  const taken = new Set();
  const out = AREAS.map((a) => {
    const files = codeFiles.filter((f) =>
      a.folders.length ? under(f, a.folders) && !taken.has(f) : !under(f, all),
    );
    for (const f of files) taken.add(f);
    const where = a.folders.length ? `under ${a.folders.join(", ")}` : `outside ${all.join(", ")}`;
    const part = `Review only this part of it: the files ${where}. Open no other file.`;
    return { name: a.name, files, part };
  });
  return out.filter((a) => a.files.length > 0);
}

/** The review's arguments for one area: its sentence after the prompt's first line, and AREA_FILES
 * code files asked instead of 80. @param {string} copy @param {{ part: string }} area
 * @returns {string[]} */
export function areaArgs(copy, area) {
  // The prompt is changed while it holds a mark for the path (a NUL is in no path), so the path
  // itself is never changed; the mark becomes the path last.
  const mark = "\0repo\0";
  const args = claudeArgs(mark);
  const [first, ...rest] = (args[1] ?? "").split("\n");
  const prompt = [first, area.part, ...rest].join("\n");
  args[1] = prompt.replace("open 80 different", `open ${AREA_FILES} different`);
  return args.map((a) => a.split(mark).join(copy));
}

/** The fixed reason of an area whose run or reading threw: no text of the error. */
export const AREA_THREW = "the run of this part stopped with an error";

/** One area's run and review; a throw of the runner or of the reading is that area's failure.
 * @param {{ run: Runner, env: Record<string, string>, signal: AbortSignal, cwd: string, copy: string }} o
 * @param {{ name: string, files: string[], part: string }} area
 * @returns {Promise<{ area: AreaRun, findings: unknown[] }>} */
async function runArea(o, area) {
  const codeFiles = area.files.length;
  try {
    const { run, env, signal, cwd, copy } = o;
    const args = areaArgs(copy, area);
    const r = await run({ command: "claude", args, cwd, env, limitMs: CLAUDE_MS, signal });
    const err = r.timedOut ? { error: "time limit" } : {};
    const review = readRun({ code: r.code, stdout: r.stdout, ...err }, copy, area.files);
    const { ok, reason, opened } = review;
    return { area: { name: area.name, ok, reason, opened, codeFiles }, findings: ok ? review.findings : [] }; // prettier-ignore
  } catch {
    return { area: { name: area.name, ok: false, reason: AREA_THREW, opened: 0, codeFiles }, findings: [] }; // prettier-ignore
  }
}

/** @param {string} cause @param {number} [codeFiles] @param {AreaRun[]} [areas] @returns {CodePart} */
const failedPart = (cause, codeFiles = 0, areas = []) => ({
  state: "failed",
  cause,
  codeFiles,
  areas,
  findings: [],
});

/** One run's stdout when it ended with exit 0, else null. @param {import("./mac-check.js").RunResult} r */
const okOut = (r) => (r.code === 0 && !r.timedOut ? r.stdout : null);

/**
 * Clone the framework's main, let Claude review the copy area by area, read each run. The temp
 * folder is removed in every case.
 * @param {{ run: Runner, env: Record<string, string>, tmp: string, signal: AbortSignal, project: string | null }} o
 * @returns {Promise<CodePart>} */
export async function codeReview({ run, env, tmp, signal, project }) {
  if (!project) return { state: "none", cause: "", codeFiles: 0, areas: [], findings: [] };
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
    /** @type {AreaRun[]} */
    const areas = [];
    /** @type {unknown[]} */
    const raw = [];
    for (const area of areaFiles(codeFiles)) {
      if (signal.aborted) break;
      const done = await runArea({ run, env, signal, cwd, copy }, area);
      areas.push(done.area);
      raw.push(...done.findings);
    }
    const failed = areas.filter((a) => !a.ok).length;
    const cause = failed ? `${failed} of ${areas.length} parts failed` : "";
    if (failed === areas.length)
      return failedPart(cause || "the copy has no code files", codeFiles.length, areas);
    const inGit = new Set(files);
    /** @param {string} rel */
    const readFile = (rel) => {
      try {
        return readFileSync(path.join(copy, rel), "utf8");
      } catch {
        return "";
      }
    };
    const findings = raw.map((f) => checkFinding(f, inGit, readFile));
    return { state: "good", cause, codeFiles: codeFiles.length, areas, findings };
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

/** "N of M parts finished". @param {CodePart} part @returns {string} */
const finishedOf = (part) =>
  `${part.areas.filter((a) => a.ok).length} of ${part.areas.length} parts finished`;

/** The Mac message of new holes: their number, the worst severity and how many parts finished.
 * @param {CodePart} part @param {string[]} holes @returns {{ title: string, body: string }} */
export function holesMessage(part, holes) {
  const n = holes.length;
  const what = `${n} new ${n === 1 ? "hole" : "holes"}, worst: ${worstOf(part, holes)}`;
  return {
    title: `Framework code: ${what}, ${finishedOf(part)}`,
    body: "Read the report on the hub page.",
  };
}

/** The round's result with the part: its cause and its report part join the fixed checks' ones.
 * @param {{ parts: string[], causes: string[] }} result @param {CodePart} part @param {string[]} holes
 * @returns {{ good: boolean, parts: string[], causes: string[] }} */
export function withCode(result, part, holes) {
  const failed = part.cause ? [`framework code: ${part.cause}`] : [];
  const causes = [...result.causes, ...failed];
  return { good: causes.length === 0, parts: [...result.parts, codeReport(part, holes)], causes };
}

/** Tell the new holes in one message; the holes whose message was shown (none when it was not).
 * @param {CodePart} part @param {string[]} holes @param {import("./mac-check.js").Announce} announce
 * @returns {Promise<string[]>} */
export async function tellHoles(part, holes, announce) {
  return holes.length > 0 && (await announce(holesMessage(part, holes))) ? holes : [];
}

/** The view's count of new holes, only when at least one part finished.
 * @param {CodePart} part @param {string[]} holes @returns {{ code?: number }} */
export const codeView = (part, holes) => (part.state === "good" ? { code: holes.length } : {});

/** One area's line in the report. @param {AreaRun} a @returns {string} */
const areaLine = (a) =>
  `Part ${a.name}: ${a.ok ? "finished" : `failed (${a.reason})`}, Claude opened ${a.opened} of ${a.codeFiles} code files.`;

/** The part's words in the report: its result, each area and, when good, every finding in full.
 * @param {CodePart} part @param {string[]} holes @returns {string} */
export function codeReport(part, holes) {
  if (part.state === "none")
    return "=== Framework code ===\nFramework code: not checked (no hub project of the domain framework)\n";
  const opened = part.areas.reduce((n, a) => n + a.opened, 0);
  const areas = [
    `Claude opened ${opened} of ${part.codeFiles} code files; ${finishedOf(part)}.`,
    ...part.areas.map(areaLine),
  ].join("\n");
  if (part.state === "failed")
    return `=== Framework code ===\nFramework code: failed (${part.cause})\n${areas}\n`;
  const result = holes.length ? holesMessage(part, holes).title : "Framework code: no new holes";
  const lines = part.findings.map((f, i) => {
    const isNew = holes.includes(HOLE + reviewKey(f)) ? " (new)" : "";
    const where = `${f.file}${f.line ? `:${f.line}` : ""} ${f.func || "-"}`;
    return `${i + 1}. ${f.severity} · ${f.kind}${isNew} · ${where}\n   title: ${f.title}\n   why: ${f.why}\n   fix: ${f.fix}`;
  });
  return `=== Framework code ===\n${result}\n${areas}\nFindings: ${part.findings.length}\n${lines.join("\n")}\n`;
}
