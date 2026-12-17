// #201: the deployed check runs at most the cap of deploy-checks per sweep, rotating, so every
// eligible issue is checked in turn; an issue not checked this sweep gives its last known item,
// so the list is complete and the cap alone records no failure.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "pulse-deployed-rotate-"));
process.env.XENOMOON_DOMAIN ??= "webapp";
const { deployedNotInProof, resetDeployedRotation } = await import("./pulse-checks.deployed.js");
const { issueDeployLine } = await import("../../cli/issuekit-plumb.deploy.js");

const RUN = "https://github.com/o/r/actions/runs/5";
const CI = { way: "pr-into-main", main: "main", goLive: "ci" };
/** @param {string} issue */
const flow = (issue) => ({ id: `t${issue}`, title: `#${issue}`, owner: "agent", status: "in_progress", kind: "flow", created: "2026-12-15", flow: { issue, at: "ready-not-published", triage: 0, fix: 0 } }); // prettier-ignore
let BOARD = [flow("7"), flow("8"), flow("10")];

/** @param {number} cap @param {(n: string) => import("../../cli/deployed.js").IssueDeployVerdict} verdictOf */
function rig(cap, verdictOf) {
  /** @type {string[]} */ const ran = [];
  /** @type {string[]} */ const failures = [];
  const io = {
    exec: async (/** @type {string} */ _b, /** @type {string[]} */ args) => {
      const n = args.at(-1) ?? "";
      ran.push(n);
      const l = issueDeployLine(n, "deploy.yml", "main", verdictOf(n), "a".repeat(40));
      return l.ok ? { ok: true, out: l.line } : { ok: false, why: "exit 1", text: l.line };
    },
    fail: (/** @type {string} */ w) => void failures.push(w),
    cap,
    readBoard: () => ({ ok: true, tasks: BOARD }),
    readWays: () => CI,
    stopOf: () => "merged",
  };
  return { io: /** @type {import("./pulse-checks.deployed.js").DeployedIo} */ (/** @type {unknown} */ (io)), ran, failures }; // prettier-ignore
}
const deployed = () => /** @type {const} */ ({ state: "deployed", sha: "a".repeat(40), url: RUN });

beforeEach(() => {
  resetDeployedRotation();
  BOARD = [flow("7"), flow("8"), flow("10")];
});

test("with the cap reached every sweep, each eligible issue is checked in turn; the unchecked keep their last item", async () => {
  /** @type {string[]} */ const seen = [];
  for (const want of [1, 2, 3, 3]) {
    const r = rig(1, deployed);
    const items = await deployedNotInProof("/p", r.io);
    assert.equal(r.ran.length, 1, "one deploy-check per sweep at cap 1");
    assert.equal(items.length, want);
    assert.deepEqual(r.failures, [], "the cap alone is no failure");
    seen.push(...r.ran);
  }
  assert.deepEqual(seen.slice(0, 3).sort(), ["10", "7", "8"]);
});

test("21 eligible issues, cap 20, two sweeps: all 21 items on the second, each issue's CLI called once, no failure", async () => {
  BOARD = Array.from({ length: 21 }, (_, i) => flow(String(100 + i)));
  const a = rig(20, deployed);
  assert.equal((await deployedNotInProof("/p", a.io)).length, 20);
  const b = rig(20, deployed);
  const items = await deployedNotInProof("/p", b.io);
  assert.equal(items.length, 21);
  assert.deepEqual([...a.ran, ...b.ran.slice(0, 1)].sort(), BOARD.map((t) => t.flow.issue).sort());
  assert.deepEqual([...a.failures, ...b.failures], []);
});

test("an issue that leaves Ready, not published drops from the last known items", async () => {
  await deployedNotInProof("/p", rig(3, deployed).io);
  BOARD = [flow("7"), { ...flow("8"), flow: { ...flow("8").flow, at: "proof" } }, flow("10")];
  await deployedNotInProof("/p", rig(0, deployed).io);
  BOARD = [flow("7"), flow("8"), flow("10")];
  const items = await deployedNotInProof("/p", rig(0, deployed).io);
  assert.deepEqual(items.map((i) => i.id).sort(), ["issue:10:deployed", "issue:7:deployed"]);
});

test("the last known items of one project are not another's", async () => {
  await deployedNotInProof("/p", rig(3, deployed).io);
  const other = rig(0, deployed);
  assert.deepEqual(await deployedNotInProof("/q", other.io), []);
});

test("a real read failure is still recorded while the cap rotates", async () => {
  const r = rig(1, () => ({ state: "undecided", reason: "history-incomplete", detail: "300 runs read" })); // prettier-ignore
  assert.deepEqual(await deployedNotInProof("/p", r.io), []);
  assert.equal(r.failures.length, 1);
});

test("a sweep that checks every eligible issue records nothing", async () => {
  const r = rig(20, deployed);
  assert.equal((await deployedNotInProof("/p", r.io)).length, 3);
  assert.deepEqual(r.failures, []);
});

test("a history too long to read is a recorded failure, never quiet", async () => {
  const r = rig(20, () => ({ state: "undecided", reason: "history-incomplete", detail: "300 runs read" })); // prettier-ignore
  assert.deepEqual(await deployedNotInProof("/p", r.io), []);
  assert.equal(r.failures.length, 3);
  assert.match(r.failures[0] ?? "", /300 runs read/);
});

test("eligibility alternating between [A1…A20, X1…X20] and [X1…X20, B1…B20] at cap 20: every X is checked within 4 sweeps", async () => {
  const ids = (/** @type {number} */ base) =>
    Array.from({ length: 20 }, (_, i) => String(base + i + 1));
  const A = ids(100);
  const X = ids(200);
  const B = ids(300);
  /** @type {Set<string>} */ const checked = new Set();
  for (let sweep = 0; sweep < 4; sweep++) {
    BOARD = (sweep % 2 ? [...X, ...B] : [...A, ...X]).map(flow);
    const r = rig(20, deployed);
    await deployedNotInProof("/p", r.io);
    for (const n of r.ran) checked.add(n);
  }
  assert.deepEqual(
    X.filter((n) => !checked.has(n)),
    [],
  );
});

test("the issues checked are those longest since their last check, never checked first", async () => {
  const r1 = rig(2, deployed);
  await deployedNotInProof("/p", r1.io);
  assert.deepEqual(r1.ran, ["7", "8"]);
  BOARD = [flow("8"), flow("7"), flow("10"), flow("11")];
  const r2 = rig(2, deployed);
  await deployedNotInProof("/p", r2.io);
  assert.deepEqual(r2.ran, ["10", "11"]);
  const r3 = rig(3, deployed);
  await deployedNotInProof("/p", r3.io);
  assert.deepEqual(r3.ran, ["8", "7", "10"]);
});

test("eligibility alternating between [A1…A20, X] and [B1…B20, X] at cap 20: X, always waiting, is checked within 2 sweeps", async () => {
  const ids = (/** @type {number} */ base) =>
    Array.from({ length: 20 }, (_, i) => String(base + i + 1));
  const [A, B] = [ids(100), ids(300)];
  /** @type {number[]} */ const xChecked = [];
  for (let sweep = 1; sweep <= 6; sweep++) {
    BOARD = [...(sweep % 2 ? A : B), "999"].map(flow);
    const r = rig(20, deployed);
    await deployedNotInProof("/p", r.io);
    if (r.ran.includes("999")) xChecked.push(sweep);
  }
  assert.equal(xChecked[0], 2, "first check of X by sweep ceil(21 / 20) = 2");
});
