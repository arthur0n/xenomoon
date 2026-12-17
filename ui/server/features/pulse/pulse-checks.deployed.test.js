// #201: Pulse's "deployed, not yet in Proof" check over a fake runner, board, way and stop.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.GAME_DIR = mkdtempSync(path.join(tmpdir(), "pulse-deployed-"));
process.env.XENOMOON_DOMAIN ??= "webapp";
const { deployedNotInProof, deployedAction, resetDeployedRotation } =
  await import("./pulse-checks.deployed.js");
beforeEach(() => {
  resetDeployedRotation();
});
const { issueDeployLine } = await import("../../cli/issuekit-plumb.deploy.js");

const HEAD = "a".repeat(40);
const RUN = "https://github.com/o/r/actions/runs/5";
const CI = { way: /** @type {const} */ ("pr-into-main"), main: "main", goLive: /** @type {const} */ ("ci") }; // prettier-ignore
/** @param {string} issue @param {string} at */
const flow = (issue, at) => ({ id: `t${issue}`, title: `#${issue}`, owner: "agent", status: "in_progress", kind: "flow", created: "2026-12-15", flow: { issue, at, triage: 0, fix: 0 } }); // prettier-ignore
const BOARD = [
  flow("7", "ready-not-published"),
  flow("8", "ready-not-published"),
  flow("9", "proof"),
];
/** @typedef {import("../../cli/deployed.js").IssueDeployVerdict} Verdict */
/** @typedef {import("./pulse-checks.deployed.js").DeployedIo} DeployedIo */
/** deploy-check's line for issue n. @param {string} n @param {Verdict | undefined} v */
const answer = (n, v) => {
  const l = issueDeployLine(n, "deploy.yml", "main", v ?? null, HEAD);
  return l.ok ? { ok: true, out: `${l.line}\n` } : { ok: false, why: "node failed (1)", text: `\n${l.line}\n` }; // prettier-ignore
};

/** @param {Record<string, Verdict>} verdicts @param {Record<string, unknown>} [o] */
function rig(verdicts, o = {}) {
  /** @type {string[]} */ const ran = [];
  /** @type {string[]} */ const failures = [];
  const io = {
    exec: async (/** @type {string} */ _bin, /** @type {string[]} */ args) => {
      const n = args.at(-1) ?? "";
      ran.push(args.slice(1).join(" "));
      return /** @type {Awaited<ReturnType<DeployedIo["exec"]>>} */ (answer(n, verdicts[n]));
    },
    fail: (/** @type {string} */ w) => void failures.push(w),
    cap: 20,
    readBoard: () => ({ ok: true, tasks: BOARD }),
    readWays: () => CI,
    stopOf: () => "merged",
    ...o,
  };
  return { io: /** @type {DeployedIo} */ (/** @type {unknown} */ (io)), ran, failures };
}

test("deployed → one act item per issue (fp the run), failed → an ask item with its link, waiting → none", async () => {
  const r = rig({ 7: { state: "deployed", sha: HEAD, url: RUN }, 8: { state: "waiting", url: RUN } }); // prettier-ignore
  const items = await deployedNotInProof("/p", r.io);
  assert.deepEqual(items, [{ id: "issue:7:deployed", fp: `deployed ${RUN}`, action: "act", title: `#7 is deployed (${RUN}) → ${deployedAction("7")}` }]); // prettier-ignore
  assert.deepEqual(r.ran, ["deploy-check 7", "deploy-check 8"]); // #9 is at Proof: not asked
  const red = rig({ 7: { state: "failed", sha: HEAD, url: RUN, failedJob: "deploy" }, 8: { state: "waiting" } }); // prettier-ignore
  const [item] = await deployedNotInProof("/p", red.io);
  assert.deepEqual(item, { id: "issue:7:deployed", fp: `failed ${RUN}`, action: "ask", title: `the deploy that carries #7 failed at "deploy" (${RUN})` }); // prettier-ignore
  assert.deepEqual(red.failures, []);
});

test("a gh read failure is recorded as a failure, never nothing to do", async () => {
  const r = rig({ 7: { state: "undecided", reason: "gh-error", detail: "HTTP 502" }, 8: { state: "waiting" } }); // prettier-ignore
  assert.deepEqual(await deployedNotInProof("/p", r.io), []);
  assert.deepEqual(r.failures, ["deploy-check 7: HTTP 502"]);
  const crash = rig({}, { exec: async () => ({ ok: false, why: "node deploy-check timed out after 10s", text: "\n" }) }); // prettier-ignore
  await deployedNotInProof("/p", crash.io);
  assert.equal(crash.failures.length, 2);
});

test("goLive not ci, no way, or a stop before the landing point: no process runs", async () => {
  for (const o of [
    { readWays: () => ({ ...CI, goLive: "none" }) },
    { readWays: () => null },
    { stopOf: () => "pr" },
    { stopOf: () => null },
  ]) {
    // prettier-ignore
    const r = rig({}, o);
    assert.deepEqual(await deployedNotInProof("/p", r.io), []);
    assert.deepEqual(r.ran, []);
  }
});

test("capped at MAX_ITEMS_PER_CHECK", async () => {
  const r = rig({ 7: { state: "deployed", sha: HEAD, url: RUN }, 8: { state: "deployed", sha: HEAD, url: RUN } }, { cap: 1 }); // prettier-ignore
  assert.equal((await deployedNotInProof("/p", r.io)).length, 1);
  assert.deepEqual(r.ran, ["deploy-check 7"]);
});

test("the fingerprint is the run: a failed item, then a deployed item for the same issue, differ and so fire again", async () => {
  const RUN2 = "https://github.com/o/r/actions/runs/6";
  const red = rig({ 7: { state: "failed", sha: HEAD, url: RUN, failedJob: "deploy" } });
  const green = rig({ 7: { state: "deployed", sha: HEAD, url: RUN2 } });
  const [a] = await deployedNotInProof("/p", red.io);
  const [b] = await deployedNotInProof("/p", green.io);
  assert.equal(a?.id, b?.id);
  assert.notEqual(a?.fp, b?.fp);
  assert.deepEqual([a?.fp, b?.fp], [`failed ${RUN}`, `deployed ${RUN2}`]);
  const [again] = await deployedNotInProof("/p", rig({ 7: { state: "deployed", sha: HEAD, url: RUN2 } }).io); // prettier-ignore
  assert.equal(again?.fp, b?.fp); // the same run is the same fingerprint: not announced twice
});

test("only Ready, not published is asked: an issue at any other board state costs no process", async () => {
  const at = ["triage", "fix", "build", "publish", "waiting-proof", "proof", "done"];
  const board = at.map((a, i) => flow(String(20 + i), a));
  const r = rig({}, { readBoard: () => ({ ok: true, tasks: board }) });
  assert.deepEqual(await deployedNotInProof("/p", r.io), []);
  assert.deepEqual(r.ran, []);
});

test("the item title names the issue and both calls to make", async () => {
  const [item] = await deployedNotInProof("/p", rig({ 7: { state: "deployed", sha: HEAD, url: RUN } }).io); // prettier-ignore
  const title = item?.title ?? "";
  assert.match(title, /^#7 is deployed/);
  assert.match(title, /tasks op "flow", to "publish"/);
  assert.match(title, /call publish for #7/);
  assert.ok(title.indexOf('to "publish"') < title.indexOf("call publish for"), title);
});
