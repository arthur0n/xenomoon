// session-cost.js on made-up logs in temp folders: which sessions are measured, the tables, the labels
// and the command itself. The counts with a rule behind them: session-cost.counts.test.js.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { parseJSON } from "../../lib/json.js";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { at, back, bash, call, event, OPTIONS, owner, project, report, result } from "./session-cost.fixture.js"; // prettier-ignore
import { measureAll, pickSessions } from "./session-cost.js";
import { agentName, failureOf, familyOf, gateKey, readKind } from "./session-cost.names.js";
import { printReport } from "./session-cost.print.js";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "session-cost.js");

test("pickSessions: finished means not written for 24 hours, real work a result and an owner line", async () => {
  const rule = { count: 5, since: "", skip: new Set([""]), now: Date.now() };
  const reply = { ts: at(0), dir: "in", type: "reply", payload: {} };
  const old = project("old", {
    "2026-01-01": [owner(0), result(1, 1)],
    "2026-01-02": [reply, result(1, 1)],
    "2026-01-03": [result(1, 1)],
    "2026-01-04": [owner(0)],
  });
  assert.deepEqual(await pickSessions(old.logDir, rule), ["2026-01-02", "2026-01-01"]);
  assert.deepEqual(await pickSessions(old.logDir, { ...rule, count: 1 }), ["2026-01-02"]);
  assert.deepEqual(await pickSessions(old.logDir, { ...rule, since: "2026-01-02" }), ["2026-01-02"]); // prettier-ignore
  const skip = new Set(["2026-01-02"]);
  assert.deepEqual(await pickSessions(old.logDir, { ...rule, skip }), ["2026-01-01"]);
  const open = project("open", { "2026-01-05": [owner(0), result(1, 1)] }, 1);
  assert.deepEqual(await pickSessions(open.logDir, rule), []);
});

test("cost, tokens and shares: by agent and model, one per message id, a sub-agent's start", async () => {
  const r = await report([
    owner(0),
    call(0, "m1", { read: 100, tools: { d1: ["Agent", { subagent_type: "tester", description: "check #7" }] } }), // prettier-ignore
    call(0, "m1", { read: 100 }),
    call(1, "a1", { write: 40, sub: ["d1", "tester"] }),
    call(2, "a2", { read: 60, sub: ["d1", "tester"] }),
    call(2, "b1", { read: 9, sub: ["earlier", "tester"] }),
    result(3, 2.5, { modelUsage: { "model-x": { outputTokens: 77 } } }),
  ]);
  assert.deepEqual(r.tables.agents, {
    main: { tokens: 100, calls: 1 },
    tester: { tokens: 109, calls: 3 },
  });
  assert.deepEqual(r.tables.models, { "model-x": { tokens: 209, calls: 4 } });
  assert.deepEqual(r.tables.starts, { tester: { dispatches: 1, tokens: 40, reread: 40 } });
  const all = r.tables.totals?.all;
  assert.deepEqual([all?.cost, all?.output, all?.cacheRead, all?.cacheWrite], [2.5, 77, 169, 40]);
  assert.deepEqual(
    r.dispatches.map((d) => [d.kind, d.tokens, d.calls, d.minutes]),
    [["tester", 100, 2, 2]],
  );
  assert.deepEqual(r.tables.issues, { "project-A #7": { reviews: 0, dispatches: 1 } });
});

test("a resumed log costs only its own part, also in its turns", async () => {
  const p = project("resumed", {
    a: [owner(0), result(1, 10)],
    b: [owner(0), call(1, "m", { read: 5 }), result(2, 12), result(3, 15)],
  });
  const r = await measureAll([{ label: "x", dir: p.logDir, tags: ["b"] }], OPTIONS);
  assert.equal(r.sessions[0]?.cost, 5);
  assert.deepEqual(r.turns.map((t) => t.cost).sort(), [2, 3]);
});

test("causes: owner, task notification, compaction, pulse, autonomous, other; status-only turns", async () => {
  const board = { b1: /** @type {[string, object]} */ (["mcp__ui__tasks", { op: "flow" }]) };
  const r = await report([
    owner(0),
    result(1, 1),
    call(2, "m1", { read: 50, tools: board }),
    back(2, "b1", "x".repeat(30)),
    result(3, 2, { origin: { kind: "task-notification" } }),
    result(4, 2, { num_turns: 0 }),
    { ts: at(5), type: "pulse", payload: { lastBeatAt: at(5) } },
    result(6, 3),
    { ts: at(7), type: "autonomousMode", payload: { lastCheckAt: at(7) } },
    result(8, 4),
    { ts: at(8), type: "pulse", payload: { lastBeatAt: at(5) } },
    result(9, 5),
  ]);
  const causes = r.tables.causes ?? {};
  assert.deepEqual(
    Object.entries(causes).map(([k, c]) => [k, c.turns, c.cost]),
    [
      ["owner", 1, 1],
      ["task notification", 1, 1],
      ["compaction", 1, 0],
      ["pulse", 1, 1],
      ["autonomous", 1, 1],
      ["other", 1, 1],
    ],
  );
  assert.deepEqual(
    [causes["task notification"]?.statusOnly, causes["task notification"]?.statusTokens],
    [1, 50],
  );
  assert.equal(causes.owner?.statusOnly, 0);
  assert.deepEqual(r.tables.board, { "main: flow": { calls: 1, chars: 30 } });
});

test("main context above the threshold, and cache rebuilds by idle gap", async () => {
  const r = await report([
    owner(0),
    call(0, "m1", { read: 100_000 }),
    call(1, "m2", { read: 200_000 }),
    call(20, "m3", { read: 10_000, write: 190_000 }),
    call(90, "m4", { write: 200_000 }),
    event(91, { type: "system", subtype: "compact_boundary" }),
    call(92, "m5", { write: 40_000 }),
    result(93, 1),
  ]);
  assert.deepEqual(r.tables.context, {
    "below the threshold": { tokens: 140_000, calls: 2, above: 0 },
    "above the threshold": { tokens: 600_000, calls: 3, above: 150_000 },
  });
  assert.deepEqual(r.tables.rebuilds, {
    "main, idle 5 to 60 min": { count: 1, tokens: 190_000 },
    "main, idle over 60 min": { count: 1, tokens: 200_000 },
  });
});

test("big results: the carry is their tokens times the later calls of the thread before a compaction", async () => {
  const r = await report([
    owner(0),
    call(0, "m1", { read: 1, tools: { t1: bash("git diff"), t2: bash("git log") } }),
    back(1, "t1", "x".repeat(20_000)),
    back(1, "t2", "x".repeat(10_000)),
    call(2, "m2", { read: 1 }),
    call(2, "s1", { read: 1, sub: ["other", "tester"] }),
    call(3, "m3", { read: 1 }),
    event(4, { type: "system", subtype: "compact_boundary" }),
    call(5, "m4", { read: 1 }),
    result(6, 1),
  ]);
  assert.deepEqual(r.tables.results, { "Bash: git": { count: 1, chars: 20_000, carry: 10_000 } });
  assert.equal(r.results[0]?.tokens, 10_000);
});

test("file reads: whole or in part, of Read and of the shell", async () => {
  const r = await report([
    owner(0),
    call(0, "m1", {
      tools: {
        a: ["Read", { file_path: "/x" }],
        b: ["Read", { file_path: "/x", offset: 5 }],
        c: bash("rtk cat x.js"),
        d: bash("cd y && sed -n 1,20p x.js"),
      },
    }),
    ...["a", "b", "c", "d"].map((id) => back(1, id, "12345")),
    result(2, 1),
  ]);
  const one = { count: 1, chars: 5 };
  assert.deepEqual(r.tables.reads, {
    "Read, whole": one,
    "Read, part": one,
    "Bash, whole": one,
    "Bash, part": one,
  });
  const kind = (/** @type {string} */ command) =>
    readKind({ id: "", name: "Bash", input: { command, ranged: false }, thread: "", ts: 0, turn: 0 }); // prettier-ignore
  assert.equal(kind("cat x.js | head -20"), "part");
  assert.equal(kind("cat > x.js <<'E'\ncat y\nE"), null);
  assert.equal(kind("npm test | tail -5"), null);
});

test("failures by cause, gates run again with nothing changed, reviews per issue", async () => {
  const gate = bash("npm run validate");
  const review = /** @type {[string, object]} */ (["mcp__ui__codex", { kind: "audit", issue: 7 }]);
  const r = await report([
    owner(0),
    call(0, "m1", { tools: { g1: gate, c1: review } }),
    call(1, "m2", { tools: { g2: gate, c2: review } }),
    call(2, "m3", { tools: { e1: ["Edit", { file_path: "/x" }] } }),
    call(3, "m4", { tools: { g3: gate } }),
    call(50, "m5", { tools: { g4: gate } }),
    back(51, "g1", "Exit code 1\nboom", { error: true }),
    back(51, "e1", "PreToolUse:Edit hook error: refused", { error: true }),
    back(51, "c1", "<tool_use_error>bad input</tool_use_error>", { error: true }),
    result(52, 1),
  ]);
  assert.deepEqual(r.tables.gates, { "gate or test": { runs: 4, repeats: 1 } });
  assert.deepEqual(r.tables.failures, {
    "command failed": { count: 1 },
    "refused by a hook or a gate": { count: 1 },
    "wrong tool use": { count: 1 },
  });
  assert.deepEqual(r.tables.reviews, { "codex: audit": { calls: 2 } });
  assert.deepEqual(r.tables.issues, { "project-A #7": { reviews: 2, dispatches: 0 } });
});

test("names: a project's own agent, server or command is never a row name", () => {
  const tool = (/** @type {string} */ name, command = "") => ({ id: "", name, input: { command, ranged: false }, thread: "", ts: 0, turn: 0 }); // prettier-ignore
  assert.equal(agentName("p-shop-writer"), "project's own agent");
  assert.equal(agentName("xenomoon:tester"), "xenomoon:tester");
  assert.equal(familyOf(tool("mcp__shop__orders")), "other MCP tool");
  assert.equal(familyOf(tool("mcp__ui__tasks")), "ui: tasks");
  assert.equal(familyOf(tool("Bash", "shop-deploy --now")), "Bash: other");
  assert.notEqual(gateKey("npm test a.js"), gateKey("npm test b.js"));
  assert.equal(gateKey("npm run build"), null);
  const ok = { id: "", thread: "", seq: 0, segment: 0, chars: 1, error: false, head: "blocked" };
  assert.equal(failureOf(ok), null);
});

test("printReport: every estimate is named, and one closing line says what the log cannot tell", async () => {
  const text = printReport(await report([owner(0), call(0, "m", { read: 5 }), result(1, 1)]), {
    detail: false,
  });
  assert.match(text, /Estimate, carry: characters \/ 4 x the later calls/);
  assert.match(text, /carry is an estimate/);
  assert.match(text, /repeats: a lower bound/);
  assert.match(text.split("\n").at(-1) ?? "", /^The log cannot tell: .*estimated start/);
});

// ---- the command itself -------------------------------------------------------------------------

/** @param {string[]} args */
const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
/** An install file with these project folders, and a labels file. @param {string[]} dirs @param {object} labels */
function install(dirs, labels) {
  const base = testTempDir("session-cost-install-");
  const file = path.join(base, ".xenomoon.json");
  const projects = Object.fromEntries(dirs.map((dir, i) => [`n${i}`, { dir, domain: "webapp" }]));
  writeFileSync(file, JSON.stringify({ projects, secretKey: "do-not-print" }));
  const labelsFile = path.join(base, "labels.json");
  writeFileSync(labelsFile, JSON.stringify(labels));
  return ["--install", file, "--labels", labelsFile];
}
const SESSION = [
  owner(0),
  call(0, "m", { read: 5, tools: { d: ["Agent", { description: "secret work", subagent_type: "tester" }] } }), // prettier-ignore
  result(1, 1),
];

test("CLI: a project without a label is refused, and neither its folder nor its name is printed", () => {
  const a = project("shopname", { "2026-01-01": SESSION });
  const r = run(install([a.dir], {}));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /project 1 of the install \(domain webapp\) has no label/);
  assert.doesNotMatch(r.stderr + r.stdout, /shopname|do-not-print/);
});

test("CLI: labels only, descriptions only with --detail, and a skipped project is named by its label", () => {
  const a = project("shopname", { "2026-01-01": SESSION, "2026-01-02": SESSION });
  const b = project("othername", { "2026-01-01": SESSION }, 1);
  const args = install([a.dir, b.dir], {
    "project-A": { dir: a.dir, costSessions: ["2026-01-02"] },
    [b.dir]: "project-B",
  });
  const plain = run([...args, "--skip-listed", "costSessions"]);
  assert.equal(plain.status, 0, plain.stderr);
  assert.match(plain.stdout, /project-A 2026-01-01/);
  assert.doesNotMatch(plain.stdout, /2026-01-02 /);
  assert.match(plain.stdout, /No finished session with real work: project-B/);
  assert.doesNotMatch(plain.stdout, /shopname|othername|secret work|do-not-print/);
  assert.doesNotMatch(run([...args, "--json"]).stdout, /shopname|secret work/);
  assert.match(run([...args, "--detail"]).stdout, /secret work/);
});

test("CLI: --logs measures the named files, --compare reads an earlier --json run", () => {
  const a = project("shopname", { "2026-01-01": SESSION });
  const file = path.join(a.logDir, "session-2026-01-01.ndjson");
  const json = run(["--logs", file, "--json"]);
  assert.equal(json.status, 0, json.stderr);
  const parsed = /** @type {{ sessions: { label: string }[] }} */ (parseJSON(json.stdout));
  assert.equal(parsed.sessions[0]?.label, "log folder 1");
  const earlier = path.join(a.dir, "before.json");
  writeFileSync(earlier, json.stdout);
  const compared = run(["--logs", file, "--compare", earlier]);
  assert.match(compared.stdout, /tokens per call +5 +5 +0%/);
  const other = run(["--logs", file, "--compare", earlier, "--gate-minutes", "5"]);
  assert.equal(other.status, 1);
  assert.match(other.stderr, /the two runs used other limits: --gate-minutes 30 before and 5 now/);
  assert.equal(run([]).status, 1);
});
