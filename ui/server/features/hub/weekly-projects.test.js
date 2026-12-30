// The private projects' weekly cards (#326 slice 4): each run of a project's report, also one missed
// between two looks, makes one card for that project only, with numbers and severities only; an
// unchanged report is not read again; a run not saved is tried again. Fake reader, temp folders and
// fake holes only: no test reaches GitHub.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { projectCode } from "../../cli/weekly-filings.js";
import { saveFile } from "./mac-check.js";
import { makeCardPost, makeWeeklyCards, readCards } from "./weekly-cards.js";
import { ghReportReader, makeProjectWatch, readSeen, repoOfRow, reportFindings, runFindings } from "./weekly-projects.js"; // prettier-ignore
import { cleanCard, findingId } from "../../../lib/weekly-card.js";
import { SEVERITIES } from "../../cli/weekly-health.js";

const APP = "/fake/alpha-app";
const SITE = "/fake/alpha-site";
/** @param {string} project @param {number} port @returns {import("./rows.js").HubRow} */
const row = (project, port) => ({ id: project, install: "/fake/install", name: project.slice(6), project, port, domain: "webapp", weekly: `https://github.com/acme/${project.slice(6)}/issues?q=x` }); // prettier-ignore
const T1 = Date.parse("2026-12-21T06:00:00.000Z");
const T2 = Date.parse("2026-12-28T06:00:00.000Z");

/** A report with fake holes: `[severity, file]` each. @param {[string, string][]} holes */
const report = (holes) =>
  [
    "Weekly health of acme/x, 2026-12-28. The weekly-health workflow rewrites this text on each run; write notes as comments.",
    "",
    "## Security review",
    "",
    "Claude opened 3 of 3 code files.",
    ...holes.flatMap(([sev, file], i) => ["", `### ${i + 1}. ${sev} · injection`, "", "```text", `file: ${file}:4`, "function: f", "title: fake hole", "why: fake", "fix: fake", "```"]), // prettier-ignore
    "",
  ].join("\n");

/** A watch over a fake reader whose report of each project has `runs`; cards made through `add`.
 * @param {Record<string, import("./weekly-projects.js").ReportRun[]>} runs
 * @param {{ add?: (run: Parameters<import("./weekly-cards.js").WeeklyCards["add"]>[0]) => Promise<{ saved: boolean, card: null }> }} [o] */
function setup(runs, o = {}) {
  const dir = testTempDir("weekly-projects-");
  const calls = { edited: 0, runs: 0 };
  /** @type {Parameters<import("./weekly-cards.js").WeeklyCards["add"]>[0][]} */
  const added = [];
  /** @type {import("./weekly-projects.js").ReportReader} */
  const read = {
    edited: (r) => (calls.edited++, Promise.resolve(runs[r.project] ? String(runs[r.project]?.length) : null)), // prettier-ignore
    runs: (r) => (calls.runs++, Promise.resolve(runs[r.project] ?? null)),
  };
  const add = o.add ?? ((/** @type {(typeof added)[0]} */ run) => (added.push(run), Promise.resolve({ saved: true, card: null }))); // prettier-ignore
  const watch = makeProjectWatch({ rows: () => [row(APP, 4001), row(SITE, 4002)], read, cards: { add }, dir, save: saveFile }); // prettier-ignore
  return { dir, watch, calls, added };
}

test("a report's findings are its review's numbers and severities; the text stays out", () => {
  const found = reportFindings(report([["high", "a.js"], ["fakesev", "b.js"], ["low", "c.js"]]), APP); // prettier-ignore
  assert.deepEqual(found.map((f) => [f.n, f.kind === "hole" ? f.severity : "", f.kind]), [[1, "high", "hole"], [3, "low", "hole"]]); // prettier-ignore
  assert.equal(found[0]?.key, `project:${APP}:injection:a.js:f`);
});

test("a run's open alerts go on the card by number and its old packages by npm name; other names are skipped", () => {
  const marker = Buffer.from(JSON.stringify({ alerts: [1, 7], packages: ["@acme/x", "fake hole text"], review: [] })).toString("base64"); // prettier-ignore
  const found = runFindings(`${report([["high", "a.js"]])}\n<!-- weekly-health-known ${marker} -->\n`, APP); // prettier-ignore
  assert.deepEqual(
    found.map(({ key: _k, ...f }) => f),
    [
      { n: 1, severity: "high", kind: "hole" },
      { n: 1, kind: "alert" },
      { n: 7, kind: "alert" },
      { n: 1, kind: "package", name: "@acme/x" },
    ],
    "alert 1 is kept beside hole 1: a finding is its kind and its number or name",
  );
  const card = { id: `weekly-2026-12-28T06-00-00-000Z-project-${projectCode(APP)}`, run: "2026-12-28", report: "~/.xenomoon/mac-check/report-2026-12-28T06-00-00.000Z.txt", findings: found.map(({ key: _k, ...f }) => f) }; // prettier-ignore
  assert.deepEqual(cleanCard(card, SEVERITIES)?.findings.map(findingId), ["hole 1", "alert 1", "alert 7", "package @acme/x"]); // prettier-ignore
  assert.equal(cleanCard({ ...card, findings: [...card.findings, { n: 1, kind: "alert" }] }, SEVERITIES), null, "the same finding twice is refused"); // prettier-ignore
});

/** gh's answer for the reader: `isPrivate` and one report issue. @param {unknown} isPrivate */
const graphql = (isPrivate) => JSON.stringify({ data: { repository: { isPrivate, issues: { nodes: [{ lastEditedAt: "2026-12-28T06:00:00Z" }] } } } }); // prettier-ignore

test("the real reader reads a report only when GitHub says the repo is private (fake gh command)", async () => {
  /** @param {() => Promise<{ stdout: string }>} answer */
  const edited = (answer) => ghReportReader({ runGh: answer }).edited(row(APP, 4001));
  assert.equal(await edited(() => Promise.resolve({ stdout: graphql(true) })), "2026-12-28T06:00:00Z"); // prettier-ignore
  assert.equal(await edited(() => Promise.resolve({ stdout: graphql(false) })), null, "public");
  assert.equal(await edited(() => Promise.resolve({ stdout: graphql("true") })), null, "not exactly true"); // prettier-ignore
  assert.equal(await edited(() => Promise.resolve({ stdout: "fake not json" })), null, "malformed");
  assert.equal(await edited(() => Promise.reject(new Error("fake gh exit 1"))), null, "nonzero exit"); // prettier-ignore
});

test("a private project's run with no new finding still keeps its dated report", async () => {
  const dir = testTempDir("weekly-projects-dated-");
  const cards = makeWeeklyCards({ dir, save: saveFile, post: () => Promise.resolve(/** @type {const} */ ("down")), announce: () => Promise.resolve(true) }); // prettier-ignore
  const made = await cards.add({ source: "project", project: APP, at: T1, text: report([]), findings: [] }); // prettier-ignore
  assert.deepEqual(made, { saved: true, card: null });
  assert.ok(existsSync(path.join(dir, "report-2026-12-21T06-00-00.000Z.txt")));
  assert.equal(readCards(dir).cards.length, 0);
});

test("each run not seen, a missed one too, makes its own card for its own project, oldest first", async () => {
  const s = setup({ [APP]: [{ at: T2, text: report([["high", "a.js"]]) }, { at: T1, text: report([["low", "b.js"]]) }] }); // prettier-ignore
  await s.watch.look();
  assert.deepEqual(s.added.map((a) => [a.project, a.at, a.source]), [[APP, T1, "project"], [APP, T2, "project"]]); // prettier-ignore
  assert.deepEqual(readSeen(s.dir).runs[APP], [T1, T2]);
});

test("an unchanged report is only looked at (the small read), not read again", async () => {
  const s = setup({ [APP]: [{ at: T1, text: report([["low", "b.js"]]) }] });
  await s.watch.look();
  await s.watch.look();
  assert.equal(s.calls.runs, 1);
  assert.equal(s.calls.edited, 4, "both projects, both looks");
  assert.equal(s.added.length, 1);
});

test("a run whose card could not be saved is tried again at the next look", async () => {
  let ok = false;
  /** @type {number[]} */
  const tried = [];
  const s = setup({ [APP]: [{ at: T1, text: report([["low", "b.js"]]) }] }, { add: (run) => (tried.push(run.at), Promise.resolve({ saved: ok, card: null })) }); // prettier-ignore
  await s.watch.look();
  assert.equal(readSeen(s.dir).edited[APP], undefined);
  ok = true;
  await s.watch.look();
  assert.deepEqual(tried, [T1, T1]);
  assert.deepEqual(readSeen(s.dir).runs[APP], [T1]);
});

test("only rows with a weekly report link are read", () => {
  assert.equal(repoOfRow(row(APP, 1)), "acme/alpha-app");
  assert.equal(repoOfRow({ ...row(APP, 1), weekly: null }), null);
});

test("a project's card goes only to its own server; another project's server never gets it", async () => {
  const dir = testTempDir("weekly-projects-cards-");
  const rows = [row(APP, 4001), row(SITE, 4002)];
  /** @type {string[]} */
  const urls = [];
  /** @type {typeof fetch} */
  const fetchImpl = (url) => (urls.push(typeof url === "string" ? url : "other"), Promise.resolve(new Response(JSON.stringify({ ok: true }), { status: 200 }))); // prettier-ignore
  // alpha-app is down; alpha-site is on.
  const snapshot = (/** @type {import("./rows.js").HubRow[]} */ rs) =>
    Promise.resolve({ rows: rs.map((r) => /** @type {import("./status.js").HubRowStatus} */ (/** @type {unknown} */ ({ ...r, state: r.project === SITE ? "on" : "off", status: { path: r.project } }))) }); // prettier-ignore
  const post = makeCardPost({ rows: () => rows, snapshot, fetchImpl });
  const cards = makeWeeklyCards({
    dir,
    save: saveFile,
    post,
    announce: () => Promise.resolve(true),
  });
  const watch = makeProjectWatch({ rows: () => rows, read: { edited: () => Promise.resolve("e1"), runs: (r) => Promise.resolve(r.project === APP ? [{ at: T1, text: report([["high", "a.js"]]) }] : []) }, cards, dir, save: saveFile }); // prettier-ignore
  await watch.look();
  assert.deepEqual(
    urls,
    [],
    "alpha-app is not running: nothing is posted, not to alpha-site either",
  );
  const kept = readCards(dir).cards;
  assert.equal(kept.length, 1);
  assert.equal(kept[0]?.project, APP);
  assert.equal(kept[0]?.delivered, undefined, "the card waits in the hub's file");
  assert.match(kept[0]?.id ?? "", /-project-[0-9a-f]{12}$/);
  assert.notEqual(projectCode(APP), projectCode(SITE), "two projects' cards never share an id");
  assert.ok(kept[0]?.id.endsWith(projectCode(APP)));
});
