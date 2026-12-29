// How a log reads (`classifyLog`), `append` and `recost`: the CLI runs against temp project folders
// and a temp history folder (XENOMOON_TOKEN_HISTORY_DIR), never the real history.json.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { parseJSON } from "../../lib/json.js";
import { classifyLog } from "./token-history.covered.js";
import { resolveLogDir } from "./token-history.measure.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SCRIPT = path.join(ROOT, "ui/server/cli/token-history.js");
const tmp = testTempDir("token-covered-");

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

test("classifyLog: result → real, tool use only → in-progress, neither → stub", () => {
  const p = project("cls", { r: [TOOL, RESULT(1)], i: [SYSTEM, TOOL], s: [SYSTEM] });
  assert.equal(classifyLog(path.join(p.logDir, "session-r.ndjson")), "real");
  assert.equal(classifyLog(path.join(p.logDir, "session-i.ndjson")), "in-progress");
  assert.equal(classifyLog(path.join(p.logDir, "session-s.ndjson")), "stub");
});

test("append: the record says its methods, and the frozen covered list stays as it is", () => {
  const p = project("app", { s1: [RESULT(0.1), RESULT(0.5)] });
  const hist = histDir();
  const covered = [{ project: "0123abcd", tag: "old", how: "audited", note: "n" }];
  writeFileSync(path.join(hist, "history.json"), JSON.stringify({ records: [], covered }));
  const r = run(hist, ["append", "--project", p.dir, "--sessions", "s1", "--note", "nt"]);
  assert.equal(r.status, 0, r.stderr);
  const h = load(hist);
  assert.equal(h.records[0]?.costMethod, "rise");
  assert.equal(h.records[0]?.globalCostMethod, "rise");
  assert.equal(h.records[0]?.method, "all-agents");
  assert.equal(h.records[0]?.covered.cost, 0.5);
  assert.deepEqual(h.covered, covered);
  assert.doesNotMatch(JSON.stringify(h), new RegExp(path.basename(p.base)));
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
  assert.equal(ra?.costMethod, "rise");
  assert.equal(ra?.method, "all-agents");
  assert.equal(ra?.processNote, "new note");
  assert.equal(ra?.topOffender, "new offender");
  assert.equal(ra?.globalCostMethod, undefined, "recost corrects only the covered figure");
  assert.equal(rb?.covered.cost, 9);
  assert.equal(rb?.costMethod, undefined);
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
