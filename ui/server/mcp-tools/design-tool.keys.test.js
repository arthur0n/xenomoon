// #286: the Design step for an issue whose board key is a repo key (x#12). In a project of three
// repos x, y, z (owner acme), flow x#12: the design op as x#12 and as 12 is accepted and approves;
// the Design and Plan comments go to issue 12 of acme/x, headed #12 (gh is a stub `run`); the
// attacked text is that Design comment (a fixed Codex answer, never the real Codex); drop, findings
// and the move to Plan pass. A one-repo project with 12 works as before. GAME_DIR is a temp dir.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import { tmpdir } from "node:os";
import path from "node:path";

const WS = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-designkeys-")));
process.env.GAME_DIR = WS;
after(() => {
  rmSync(WS, { recursive: true, force: true });
});
mkdirSync(path.join(WS, ".xenomoon"));
const XYZ = ["x", "y", "z"].map((n) => ({ name: n, path: n, remote: `git@github.com:acme/${n}.git` })); // prettier-ignore
writeFileSync(path.join(WS, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: XYZ })); // prettier-ignore
for (const r of XYZ) mkdirSync(path.join(WS, r.name));
// A fake `gh` first on PATH: anything that is not stubbed below logs and fails, never the network.
const BIN = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-designkeys-gh-")));
after(() => {
  rmSync(BIN, { recursive: true, force: true });
});
const GH_LOG = path.join(BIN, "gh.log");
writeFileSync(path.join(BIN, "gh"), `#!/bin/sh\necho "$*" >> "${GH_LOG}"\nexit 1\n`);
chmodSync(path.join(BIN, "gh"), 0o755);
process.env.PATH = `${BIN}${path.delimiter}${process.env.PATH ?? ""}`;

const { makeDesignTool } = await import("./design-tool.js");
const { makeCallerQueue } = await import("../core/session-permissions.js");
const { DESIGN_TOOL } = await import("../core/config.js");
const { publishDesign, issueTarget } = await import("../features/tasks/design-publish.js");
const { attackStart, attackEnd, designAttackNote } = await import("./design-attack.js");
const { setToolIssueForTests } = await import("./issue-ctx.js");
const { findOpenFlow, FLOW_VERSION } = await import("../features/tasks/flow-task.js");
const store = await import("../features/tasks/tasks-store.js");
const S = await import("./design-tool-test-support.js");

/** A board with one open flow task of `key` at Design. @param {string} key */
function seedAtDesign(key) {
  const flow = { issue: key, at: "design", triage: 0, fix: 0, prFix: 0, v: FLOW_VERSION };
  const task = { id: "t1", title: `${key} · Design`, owner: "agent", status: "in_progress", kind: "flow", created: "now", flow }; // prettier-ignore
  writeFileSync(path.join(WS, ".xenomoon", "tasks.json"), JSON.stringify([task]));
}

/** A `run` stub answering like git and gh; it logs each gh line. */
function stubRun() {
  /** @type {string[]} */
  const calls = [];
  /** @type {import("../features/tasks/design-publish.js").RunFn} */
  const run = (cmd, args) => {
    const line = [cmd, ...args].join(" ");
    if (cmd === "gh") calls.push(line);
    const ok = (/** @type {string} */ out) => ({ status: 0, out, err: "" });
    if (cmd === "git") return ok(WS);
    return ok(line.includes("-X POST") ? '{"id": 7}' : "[]");
  };
  return { calls, run };
}

/** The design tool: the owner approves or answers every screen, comments go through the stub gh,
 * drops are recorded with where issueTarget sends them. */
function makeTool() {
  const gh = stubRun();
  /** @type {string[]} */
  const bodies = [];
  /** @type {unknown[]} */
  const drops = [];
  const callers = makeCallerQueue();
  /** @param {string} _kind @param {{ input: { screen: string, slices?: { n: number }[], findings?: { id: string }[] } }} p */
  const owner = async (_kind, p) =>
    p.input.screen === "design"
      ? { values: { slices: Object.fromEntries((p.input.slices ?? []).map((s) => [s.n, "approve"])) } } // prettier-ignore
      : { values: { findings: Object.fromEntries((p.input.findings ?? []).map((f) => [f.id, "leave"])) } }; // prettier-ignore
  const tool = makeDesignTool(
    /** @type {any} */ (owner),
    /** @type {any} */ (() => undefined),
    callers,
    (input) =>
      publishDesign(
        { ...input, projectDir: WS },
        {
          run: gh.run,
          upsertComment: (i) => (bodies.push(`${i.repo} ${i.issue} ${/^## .*$/m.exec(i.body)?.[0]}`), { id: i.kind === "design" ? "7" : "8", created: true }), // prettier-ignore
        },
      ),
    ({ issue }) => (drops.push(issueTarget(WS, issue, gh.run)), { ok: true }),
  );
  let n = 0;
  /** @param {Record<string, unknown>} input @param {string} [agent] */
  const call = async (input, agent = "main") => {
    const extra = S.dispatched(callers, DESIGN_TOOL, agent, `c-${++n}`);
    const r = await tool.handler(/** @type {any} */ ({ title: undefined, lines: undefined, slices: undefined, findings: undefined, ...input }), extra); // prettier-ignore
    assert.ok(!S.isError(r), S.textOf(r));
    return S.textOf(r);
  };
  return { call, bodies, drops };
}

const PROSE =
  '## [P1] Cache never expires\n- where: design: "keep forever"\n\n' +
  '## [P2] No log line\n- where: design: "one function"\n\n' +
  "TOTAL: 2 findings (0 P0, 1 P1, 1 P2, 0 P3)";

/** The attack of `issue` on a fixed Codex answer: the attacked text. @param {string | number} issue */
function attack(issue) {
  const pin = attackStart("adversarial-review", { issue });
  assert.ok(pin && typeof pin === "object", typeof pin === "string" ? pin : "no pin");
  try {
    const note = designAttackNote("design", pin, 0, PROSE, path.join(WS, "attack.md"));
    assert.match(note, /saved for .*: 2 findings/);
  } finally {
    attackEnd(pin);
  }
  return pin.design;
}

const DESIGN = { op: "design", lines: S.LINES, slices: S.SLICES };

test("x#12 of a 3-repo project goes through the whole Design step, as x#12 and as 12", async () => {
  seedAtDesign("x#12");
  const t = makeTool();
  assert.match(await t.call({ ...DESIGN, issue: "12" }), /The Design of x#12 is approved[\s\S]*Design and Plan are on the issue\./); // prettier-ignore
  assert.match(await t.call({ ...DESIGN, issue: "x#12" }), /The Design of x#12 is approved/);
  assert.deepEqual(t.bodies, [
    "acme/x 12 ## 🔬 DESIGN — #12",
    "acme/x 12 ## 📋 PLAN — #12",
    "acme/x 12 ## 🔬 DESIGN — #12",
    "acme/x 12 ## 📋 PLAN — #12",
  ]);
  const attacked = attack("x#12");
  assert.match(attacked, /^## 🔬 DESIGN — #12$/m);
  const saved = findOpenFlow(store.readTasks(), "x#12")?.flow?.attack;
  const second = saved?.findings[1];
  assert.ok(second, "two findings saved");
  await t.call({ op: "drop", issue: "12", id: second.id, why: "Not this issue.", findingTitle: second.title }, "senior-analyst"); // prettier-ignore
  assert.deepEqual(t.drops, [{ repo: "acme/x", number: "12" }]);
  const first = saved.findings[0]?.id ?? "";
  assert.match(await t.call({ op: "findings", issue: "x#12", findings: [S.say(first)] }), /x#12 is ready: move it to Plan/); // prettier-ignore
  await S.moveTo(/** @type {any} */ ("x#12"), "plan");
  assert.equal(findOpenFlow(store.readTasks(), "x#12")?.flow?.at, "plan");
});

test("a one-repo project: issue 12 works as before", async (t) => {
  setToolIssueForTests({ repos: [] });
  t.after(() => {
    setToolIssueForTests(null);
  });
  seedAtDesign("12");
  const tool = makeTool();
  assert.match(await tool.call({ ...DESIGN, issue: 12 }), /The Design of #12 is approved/);
  assert.match(attack(12), /^## 🔬 DESIGN — #12$/m);
});
