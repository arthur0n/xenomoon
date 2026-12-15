// The covered list (`cover`, `uncovered`, `append`) and `recost`: the CLI runs against temp project
// folders and a temp history folder (XENOMOON_TOKEN_HISTORY_DIR), never the real history.json.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { classifyLog, projectKey } from "./token-history.covered.js";
import { resolveLogDir } from "./token-history.measure.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SCRIPT = path.join(ROOT, "ui/server/cli/token-history.js");
const tmp = mkdtempSync(path.join(tmpdir(), "token-covered-"));
after(() => {
  rmSync(tmp, { recursive: true, force: true });
});

const RESULT = (/** @type {number} */ c) =>
  JSON.stringify({ message: { type: "result", total_cost_usd: c, usage: { input_tokens: 1 } } });
const TOOL = JSON.stringify({
  message: { type: "assistant", message: { content: [{ type: "tool_use", name: "Read" }] } },
});
const SYSTEM = JSON.stringify({ message: { type: "system", subtype: "init" } });

let n = 0;
/** A fresh project folder named `name` with `logs` (tag → lines), and a fresh history folder.
 * @param {string} name @param {Record<string, string[]>} logs */
function project(name, logs, base = mkdtempSync(path.join(tmp, "p-"))) {
  const dir = path.join(base, name);
  const logDir = path.join(dir, ".xenomoon", "logs");
  mkdirSync(logDir, { recursive: true });
  for (const [tag, lines] of Object.entries(logs))
    writeFileSync(path.join(logDir, `session-${tag}.ndjson`), lines.join("\n") + "\n");
  return { dir, logDir, base };
}
const histDir = () => {
  n += 1;
  const d = path.join(tmp, `hist-${n}`);
  mkdirSync(d);
  return d;
};
/** @param {string} hist @param {string[]} args */
const run = (hist, args) =>
  spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, XENOMOON_TOKEN_HISTORY_DIR: hist },
  });
/** @param {string} hist @returns {import("./token-history.measure.js").History} */
const load = (hist) =>
  /** @type {any} */ (parseJSON(readFileSync(path.join(hist, "history.json"), "utf8")));

test("projectKey: the first 8 hex of the sha256 of the project's folder name, not of its path", () => {
  const want = createHash("sha256").update("alpha").digest("hex").slice(0, 8);
  assert.equal(projectKey("/x/y/alpha"), want);
  assert.equal(projectKey("/other/alpha/"), want);
  assert.notEqual(projectKey("/x/y/beta"), want);
});

test("classifyLog: result → real, tool use only → in-progress, neither → stub", () => {
  const p = project("cls", { r: [TOOL, RESULT(1)], i: [SYSTEM, TOOL], s: [SYSTEM] });
  assert.equal(classifyLog(path.join(p.logDir, "session-r.ndjson")), "real");
  assert.equal(classifyLog(path.join(p.logDir, "session-i.ndjson")), "in-progress");
  assert.equal(classifyLog(path.join(p.logDir, "session-s.ndjson")), "stub");
});

test("cover: a tag with no log is refused and no history file is written", () => {
  const p = project("refuse", { a: [RESULT(1)] });
  const hist = histDir();
  const r = run(hist, ["cover", "--project", p.dir, "--sessions", "a,nope", "--note", "x"]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /nope/);
  assert.equal(existsSync(path.join(hist, "history.json")), false);
});

test("cover --before: only real sessions are stored as skipped; stub, in-progress and covered are counted", () => {
  const p = project("before", {
    "2026-12-01T00-00-00-000Z": [RESULT(1)],
    "2026-12-02T00-00-00-000Z": [SYSTEM],
    "2026-12-03T00-00-00-000Z": [TOOL],
    "2026-12-20T00-00-00-000Z": [RESULT(1)],
  });
  const hist = histDir();
  const args = ["cover", "--project", p.dir, "--before", "2026-12-14", "--note", "not audited"];
  const first = run(hist, args);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /covered 1 .* 0 already covered, 1 stub\(s\), 1 in progress/);
  assert.deepEqual(load(hist).covered, [
    {
      project: projectKey(p.dir),
      tag: "2026-12-01T00-00-00-000Z",
      how: "skipped",
      note: "not audited",
    },
  ]);
  const again = run(hist, args);
  assert.match(again.stdout, /covered 0 .* 1 already covered/);
  assert.equal(load(hist).covered?.length, 1);
});

test("the same tag in two projects stays two entries, and neither project name is in the file", () => {
  const base = mkdtempSync(path.join(tmp, "two-"));
  const a = project("alphaproj", { t1: [RESULT(1)] }, base);
  const b = project("betaproj", { t1: [RESULT(2)] }, base);
  const hist = histDir();
  for (const p of [a, b])
    assert.equal(
      run(hist, ["cover", "--project", p.dir, "--sessions", "t1", "--note", "n"]).status,
      0,
    );
  const text = readFileSync(path.join(hist, "history.json"), "utf8");
  assert.deepEqual(
    load(hist).covered?.map((e) => e.project),
    [projectKey(a.dir), projectKey(b.dir)],
  );
  assert.doesNotMatch(text, /alphaproj|betaproj/);
  assert.doesNotMatch(text, new RegExp(base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("uncovered: a stub is printed as a stub, never stored, and as real once it gets a turn", () => {
  const p = project("grow", { g: [SYSTEM], done: [RESULT(1)] });
  const hist = histDir();
  writeFileSync(path.join(hist, "history.json"), JSON.stringify({ records: [] }));
  const json = () =>
    /** @type {{ logs: unknown }[]} */ (
      parseJSON(run(hist, ["uncovered", "--project", p.dir, "--json"]).stdout)
    )[0]?.logs;
  assert.deepEqual(json(), [
    { tag: "done", class: "real" },
    { tag: "g", class: "stub" },
  ]);
  assert.equal(
    run(hist, ["cover", "--project", p.dir, "--sessions", "g", "--note", "n"]).status,
    0,
  );
  assert.equal(load(hist).covered, undefined);
  appendFileSync(path.join(p.logDir, "session-g.ndjson"), RESULT(3) + "\n");
  assert.deepEqual(json(), [
    { tag: "done", class: "real" },
    { tag: "g", class: "real" },
  ]);
});

test("append: the record carries costMethod last and its sessions are covered as audited", () => {
  const p = project("app", { s1: [RESULT(0.1), RESULT(0.5)] });
  const hist = histDir();
  const r = run(hist, ["append", "--project", p.dir, "--sessions", "s1", "--note", "nt"]);
  assert.equal(r.status, 0, r.stderr);
  const h = load(hist);
  assert.equal(h.records[0]?.costMethod, "last");
  assert.equal(h.records[0]?.globalCostMethod, "last");
  assert.equal(h.records[0]?.covered.cost, 0.5);
  assert.deepEqual(h.covered, [
    { project: projectKey(p.dir), tag: "s1", how: "audited", note: "nt" },
  ]);
});

test("append: a stub or an in-progress session is refused and no history file is written", () => {
  const p = project("unfinished", { ok: [RESULT(1)], s: [SYSTEM], i: [SYSTEM, TOOL] });
  for (const bad of ["s", "i"]) {
    const hist = histDir();
    const r = run(hist, ["append", "--project", p.dir, "--sessions", `ok,${bad}`, "--note", "n"]);
    assert.equal(r.status, 1, bad);
    assert.match(r.stderr, new RegExp(`not a finished session .*${bad} \\(`), bad);
    assert.equal(existsSync(path.join(hist, "history.json")), false, bad);
  }
});

test("cover --before: a value that is not a calendar date is refused before anything is written", () => {
  const p = project("baddate", { "2026-12-01T00-00-00-000Z": [RESULT(1)] });
  for (const before of ["tomorrow", "2026-02-30", "2026-1-05"]) {
    const hist = histDir();
    const r = run(hist, ["cover", "--project", p.dir, "--before", before, "--note", "n"]);
    assert.equal(r.status, 1, before);
    assert.match(r.stderr, /not a calendar date/, before);
    assert.equal(existsSync(path.join(hist, "history.json")), false, before);
  }
});

// ---- recost -----------------------------------------------------------------------------------

/** @param {string} date @param {string[]} sessions @param {number} cost */
const oldRec = (date, sessions, cost) => ({
  date,
  sessions,
  covered: { cost, turns: 1, costPerTurn: cost },
  global: { cost, total: 0, hitRate: 0, sessionCount: 1, incompleteSessions: 0 },
  topOffender: "old offender",
  opportunities: [],
  processNote: "old note",
});

/** Two projects, each with one log, and two old records of one date: one per project. */
function twoRecords() {
  const base = mkdtempSync(path.join(tmp, "rc-"));
  const a = project("ra", { sa: [RESULT(1), RESULT(4)] }, base);
  const b = project("rb", { sb: [RESULT(2), RESULT(7)] }, base);
  const hist = histDir();
  const h = { records: [oldRec("2026-12-15", ["sa"], 5), oldRec("2026-12-15", ["sb"], 9)] };
  writeFileSync(path.join(hist, "history.json"), JSON.stringify(h));
  return { a, b, hist };
}

test("recost: picks the one record of that date with those sessions and recomputes it", () => {
  const { a, hist } = twoRecords();
  const r = run(hist, [
    "recost",
    "--date",
    "2026-12-15",
    "--sessions",
    "sa",
    "--project",
    a.dir,
    "--note",
    "new note",
    "--offender",
    "new offender",
  ]);
  assert.equal(r.status, 0, r.stderr);
  const [ra, rb] = load(hist).records;
  assert.equal(ra?.covered.cost, 4);
  assert.equal(ra?.costMethod, "last");
  assert.equal(ra?.processNote, "new note");
  assert.equal(ra?.topOffender, "new offender");
  assert.equal(ra?.globalCostMethod, undefined, "recost corrects only the covered figure");
  assert.equal(rb?.covered.cost, 9);
  assert.equal(rb?.costMethod, undefined);
  assert.deepEqual(load(hist).covered, [
    { project: projectKey(a.dir), tag: "sa", how: "audited", note: "new note" },
  ]);
});

test("recost: no record with that date and those sessions is refused, nothing written", () => {
  const { a, hist } = twoRecords();
  const before = readFileSync(path.join(hist, "history.json"), "utf8");
  const args = ["recost", "--date", "2026-12-16", "--sessions", "sa", "--project", a.dir];
  const r = run(hist, args);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /0 records/);
  assert.equal(readFileSync(path.join(hist, "history.json"), "utf8"), before);
});

test("recost: several records with that date and those sessions are refused", () => {
  const { a, hist } = twoRecords();
  const h = { records: [oldRec("2026-12-15", ["sa"], 5), oldRec("2026-12-15", ["sa"], 6)] };
  writeFileSync(path.join(hist, "history.json"), JSON.stringify(h));
  const r = run(hist, ["recost", "--date", "2026-12-15", "--sessions", "sa", "--project", a.dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /2 records/);
});

test("recost: a missing log is refused and nothing is written", () => {
  const { b, hist } = twoRecords();
  const before = readFileSync(path.join(hist, "history.json"), "utf8");
  // The record of `sa` exists, but `sa` has no log in project b.
  const r = run(hist, ["recost", "--date", "2026-12-15", "--sessions", "sa", "--project", b.dir]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /missing session log/);
  assert.equal(readFileSync(path.join(hist, "history.json"), "utf8"), before);
});

test("recost: a session that is a stub or in progress is refused and nothing is written", () => {
  for (const lines of [[SYSTEM], [SYSTEM, TOOL]]) {
    const p = project("rcu", { su: lines });
    const hist = histDir();
    const h = { records: [oldRec("2026-12-15", ["su"], 5)] };
    writeFileSync(path.join(hist, "history.json"), JSON.stringify(h));
    const before = readFileSync(path.join(hist, "history.json"), "utf8");
    const r = run(hist, ["recost", "--date", "2026-12-15", "--sessions", "su", "--project", p.dir]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /not a finished session/);
    assert.equal(readFileSync(path.join(hist, "history.json"), "utf8"), before);
  }
});

test("--project <dir> resolves in a checkout that has no install configuration", () => {
  const bare = mkdtempSync(path.join(tmp, "bare-"));
  const p = project("solo", {});
  assert.deepEqual(resolveLogDir(bare, p.dir), { ok: true, dir: p.logDir, project: p.dir });
});
