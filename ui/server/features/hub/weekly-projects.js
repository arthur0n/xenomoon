// The weekly cards of the private projects (#326, slice 4). Every 5 minutes the hub looks at the
// weekly-health report of each project that has one (a project's check writes it only in a private
// repo). One small read gives when the report was last edited; when that changed, the hub reads the
// report and its edit history (F4: every run is an edit of the one report, so a missed run is not
// lost), and gives each run it has not seen to the weekly cards: the run's report is kept dated on
// the Mac, then one card of its new findings goes to that project's own server. A card carries a
// finding's number and severity only; its text stays in the dated report. The hub's file of seen
// runs (weekly-projects.json, 0600) is beside the cards.
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { isPackageName, SOURCE } from "../../../lib/weekly-card.js";
import { applyProjectGithubIdentity } from "../../core/gh-token.js";
import { knownFrom, SEVERITIES } from "../../cli/weekly-health.js";

/** @typedef {import("./weekly-cards.js").SourceFinding} SourceFinding */
/** @typedef {import("./rows.js").HubRow} HubRow */
/** One version of a project's report: when it was written and its text.
 * @typedef {{ at: number, text: string }} ReportRun */
/** What GitHub says of a project's report: `edited` the last edit time (the small read), `runs`
 * every version (the full read). Null when there is no report or it could not be read.
 * @typedef {{ edited: (row: HubRow) => Promise<string | null>, runs: (row: HubRow) => Promise<ReportRun[] | null> }} ReportReader */
/** @typedef {{ edited: Record<string, string>, runs: Record<string, number[]> }} SeenFile */

export const SEEN_FILE = "weekly-projects.json";
/** How often each private project's report is looked at (F11). */
export const LOOK_MS = 5 * 60 * 1000;
const GH_MS = 30 * 1000;
const HEADING = /^### (\d+)\. (\S+) · (.+?)(?: · \[open the file\].*)?$/;

/** The repo of a row's weekly link (https://github.com/<owner>/<name>/issues?...), or null.
 * @param {HubRow} row @returns {string | null} */
export function repoOfRow(row) {
  const m = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\?/.exec(row.weekly ?? "");
  return m?.[1] ?? null;
}

/** Is `text` a whole weekly-health report? @param {unknown} text @returns {text is string} */
export const isReport = (text) =>
  typeof text === "string" && text.startsWith("Weekly health of ") && text.includes("\n## Security review\n"); // prettier-ignore

/**
 * The findings of a report's security review: number, severity and a private key (the project, the
 * kind, the file and the function), never more. A heading with an unknown severity is skipped.
 * @param {string} text @param {string} project @returns {SourceFinding[]} */
export function reportFindings(text, project) {
  const lines = text.slice(text.indexOf("\n## Security review\n")).split("\n");
  /** @type {SourceFinding[]} */
  const out = [];
  lines.forEach((line, i) => {
    const m = HEADING.exec(line);
    const severity = SEVERITIES.find((s) => s === m?.[2]);
    if (!m || !severity) return;
    const near = lines.slice(i + 1, i + 6);
    const file = (near.find((l) => l.startsWith("file: ")) ?? "").slice(6).replace(/:\d+$/, "");
    const func = (near.find((l) => l.startsWith("function: ")) ?? "").slice(10);
    const key = `project:${project}:${m[3] ?? ""}:${file}:${func}`;
    out.push({ key, n: Number(m[1]), severity, kind: "hole" });
  });
  return out;
}

/** A private project's run: the review's holes, then the open Dependabot alerts (their numbers)
 * and the old packages (their names, `n` their place) of the report's hidden list (knownFrom); a
 * name that is not an npm name is skipped. A finding is its kind and its number or name
 * (findingId): an alert keeps its number when a hole has the same one.
 * @param {string} text @param {string} project @returns {SourceFinding[]} */
export function runFindings(text, project) {
  const holes = reportFindings(text, project);
  const known = knownFrom(text);
  /** @type {SourceFinding[]} */
  const alerts = [...new Set(known.alerts)]
    .filter((n) => Number.isSafeInteger(n) && n > 0)
    .map((n) => ({ key: `project:${project}:alert:${n}`, n, kind: "alert" }));
  /** @type {SourceFinding[]} */
  const packages = [...new Set(known.packages.filter(isPackageName))].map((name, i) => ({
    key: `project:${project}:package:${name}`,
    n: i + 1,
    kind: "package",
    name,
  }));
  return [...holes, ...alerts, ...packages];
}

/** The hub's file of seen runs; empty when missing or unreadable. @param {string} dir
 * @returns {SeenFile} */
export function readSeen(dir) {
  try {
    /** @type {unknown} */
    const parsed = JSON.parse(readFileSync(path.join(dir, SEEN_FILE), "utf8"));
    const raw = /** @type {Partial<SeenFile> | null} */ (parsed);
    /** @template T @param {T | undefined} x @returns {x is T} */
    const ok = (x) => !!x && typeof x === "object" && !Array.isArray(x);
    const { edited, runs } = raw ?? {};
    return { edited: ok(edited) ? edited : {}, runs: ok(runs) ? runs : {} };
  } catch {
    return { edited: {}, runs: {} };
  }
}

/**
 * The private projects' weekly cards. `look` reads every project with a weekly report once;
 * `start` looks now and every LOOK_MS. A run is seen only once its card is saved (or it had no
 * new finding); a run that could not be saved is tried again at the next look.
 * @param {{ rows: () => HubRow[], read: ReportReader, cards: Pick<import("./weekly-cards.js").WeeklyCards, "add">, dir: string, save: import("./weekly-cards.js").Save }} deps
 */
export function makeProjectWatch({ rows, read, cards, dir, save }) {
  /** @type {ReturnType<typeof setInterval> | null} */
  let timer = null;
  /** @type {Promise<void> | null} */
  let running = null;
  /** @param {SeenFile} f */
  const write = (f) => save(dir, SEEN_FILE, JSON.stringify(f, null, 2));

  /** @param {HubRow} row */
  const lookAt = async (row) => {
    const edited = await read.edited(row);
    if (!edited || readSeen(dir).edited[row.project] === edited) return;
    const runs = await read.runs(row);
    if (!runs) return;
    for (const run of [...runs].sort((a, b) => a.at - b.at)) {
      if ((readSeen(dir).runs[row.project] ?? []).includes(run.at)) continue;
      const findings = runFindings(run.text, row.project);
      const { saved } = await cards.add({ source: SOURCE.project, project: row.project, at: run.at, text: run.text, findings }); // prettier-ignore
      if (!saved) return;
      const f = readSeen(dir);
      if (!write({ ...f, runs: { ...f.runs, [row.project]: [...(f.runs[row.project] ?? []), run.at] } })) return; // prettier-ignore
    }
    const f = readSeen(dir);
    write({ ...f, edited: { ...f.edited, [row.project]: edited } });
  };

  const lookOnce = async () => {
    for (const row of rows().filter((r) => repoOfRow(r))) await lookAt(row).catch(() => {}); // one project's failure stops no other
  };
  const look = () => {
    running ??= lookOnce().finally(() => {
      running = null;
    });
    return running;
  };
  return {
    look,
    start: () => {
      if (timer) return;
      void look();
      timer = setInterval(() => void look(), LOOK_MS);
      timer.unref();
    },
    stop: () => {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

const run = promisify(execFile);
const EDITED_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){isPrivate issues(labels:["weekly-health"],states:OPEN,first:1,orderBy:{field:CREATED_AT,direction:ASC}){nodes{lastEditedAt createdAt}}}}`;
const RUNS_QUERY = `query($owner:String!,$name:String!){repository(owner:$owner,name:$name){isPrivate issues(labels:["weekly-health"],states:OPEN,first:1,orderBy:{field:CREATED_AT,direction:ASC}){nodes{lastEditedAt createdAt body userContentEdits(first:100){nodes{editedAt diff}}}}}}`;

/** @typedef {{ lastEditedAt?: string | null, createdAt?: string, body?: string, userContentEdits?: { nodes?: { editedAt?: string, diff?: string | null }[] } }} ReportNode */

/**
 * The real reader: `gh api graphql` run as the project's own GitHub login (its github block,
 * applyProjectGithubIdentity), in the project's folder. A public repo gives nothing. GitHub's docs
 * do not say that an edit's `diff` is the whole text of that version (#326 F4): a version is kept
 * only when it is a whole report. The repo counts as private only when GitHub says
 * `isPrivate: true`; a failed command or output that is not that JSON counts as public (nothing).
 * `runGh` replaces the command in tests.
 * @param {{ runGh?: (cmd: string, args: string[], opts: object) => Promise<{ stdout: string }> }} [deps]
 * @returns {ReportReader} */
export function ghReportReader({ runGh = run } = {}) {
  /** @param {HubRow} row @param {string} query @returns {Promise<ReportNode | null>} */
  const node = async (row, query) => {
    const [owner, name] = (repoOfRow(row) ?? "").split("/");
    if (!owner || !name) return null;
    /** @type {Record<string, string | undefined>} */
    const env = { ...process.env };
    applyProjectGithubIdentity({ projectDir: row.project, env });
    const args = ["api", "graphql", "-f", `query=${query}`, "-F", `owner=${owner}`, "-F", `name=${name}`]; // prettier-ignore
    try {
      const { stdout } = await runGh("gh", args, { cwd: row.project, env, timeout: GH_MS });
      const parsed = /** @type {unknown} */ (JSON.parse(stdout));
      const repo = /** @type {{ data?: { repository?: { isPrivate?: boolean, issues?: { nodes?: ReportNode[] } } } } | null} */ (parsed)?.data?.repository; // prettier-ignore
      return repo?.isPrivate === true ? (repo.issues?.nodes?.[0] ?? null) : null;
    } catch {
      return null;
    }
  };
  return {
    edited: async (row) => {
      const n = await node(row, EDITED_QUERY);
      return n ? (n.lastEditedAt ?? n.createdAt ?? null) : null;
    },
    runs: async (row) => {
      const n = await node(row, RUNS_QUERY);
      if (!n) return null;
      const past = (n.userContentEdits?.nodes ?? []).map((e) => ({ at: Date.parse(e.editedAt ?? ""), text: e.diff })); // prettier-ignore
      const now = { at: Date.parse(n.lastEditedAt ?? n.createdAt ?? ""), text: n.body };
      /** @type {ReportRun[]} */
      const out = [];
      for (const v of [...past, now])
        if (Number.isFinite(v.at) && isReport(v.text) && !out.some((o) => o.at === v.at))
          out.push({ at: v.at, text: v.text });
      return out;
    },
  };
}
