// #221 slice 1: op "flow" to waiting-owner with `adopt: true` opens the owner's adopt card for the
// open pull requests that cite the issue; the pick "Adopt, How far: <stop>" writes How far into the
// issue body and the board, sets `adopted` and moves the same flow task to Publish. gh, the way, the
// repos and the workspace are injected (publishDeps), never run. GAME_DIR is a temp dir set before
// the dynamic import.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined));

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-adopt-")));
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { issueStop } = await import("./flow-objective.js");
const { move } = await import("./flow-machine.js");
const { flowRules } = await import("./flow-task.js");
const { adoptOptions } = await import("./tasks-store.wait.adopt.js");

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("./flow-machine.js").WaitFlow} WaitFlow */
const dir = path.join(scratch, ".xenomoon");
const tasksFile = path.join(dir, "tasks.json");
const settingsFile = path.join(dir, "settings.json");
const NOW = "2026-12-19T00:00:00.000Z";
const OWNER = /** @type {const} */ ({ by: "owner" });
const W = "waiting-owner";
const BODY = "What: a thing\nHow far: push, as the owner confirmed\nProof: the page";

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const github = { user: "alpha-dev", commitEmail: "dev@example.invalid", issuesRepo: "alpha-site/issues" }; // prettier-ignore
  writeFileSync(settingsFile, JSON.stringify({ github }));
  startedOn(settingsFile);
  const flow = { issue: "84", at: "build", triage: 1, fix: 0, prFix: 0 };
  writeFileSync(tasksFile, JSON.stringify([{ id: "t1", title: "#84", owner: "agent", status: "in_progress", kind: "flow", created: NOW, flow }]) + "\n"); // prettier-ignore
});

const raw = () => readFileSync(tasksFile, "utf8");
/** @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(raw()));
  return /** @type {Task[]} */ (parsed);
};
const state = () => /** @type {WaitFlow} */ (board().find((t) => t.kind === "flow")?.flow);

/** Open PRs as gh lists them: #12 and #9 into main cite #84, #15 into develop cites it, #20 does not. */
const PRS = [
  { number: 12, title: "fix: part two", body: "Refs #84", baseRefName: "main", headRefName: "fix/84-b" }, // prettier-ignore
  { number: 15, title: "fix: other base (#84)", body: "", baseRefName: "develop", headRefName: "fix/84-c" }, // prettier-ignore
  { number: 20, title: "chore: unrelated", body: "Refs #8", baseRefName: "main", headRefName: "chore/x" }, // prettier-ignore
  { number: 9, title: "fix: part one (#84)", body: "", baseRefName: "main", headRefName: "fix/84-a" }, // prettier-ignore
];

/** The injected readers: `prs` listed, the way `way`, `repos` workspace children, the issue `body`;
 * `edit` answers `gh issue edit` (throws to fail).
 * @param {{ prs?: object[], way?: string, repos?: number, edit?: () => string, calls?: string[][], body?: string }} [o] */
const deps = ({
  prs = PRS,
  way = "pr-into-main",
  repos = 0,
  edit = () => "",
  calls = [],
  body = BODY,
} = {}) => ({
  repo: () => ({ code: "alpha-site/code", issues: "alpha-site/issues", form: /** @type {const} */ ("hash") }), // prettier-ignore
  ways: () => /** @type {any} */ ({ way, main: "main", develop: "develop" }),
  workspace: () => (repos ? { repos: Array.from({ length: repos }, (_, i) => ({ name: `r${i}`, dir: `/r${i}` })) } : null), // prettier-ignore
  /** @param {string[]} args */
  gh: (args) => {
    calls.push(args);
    if (args[0] === "pr") return JSON.stringify(prs);
    if (args[1] === "edit") return edit();
    return JSON.stringify({ state: "OPEN", body });
  },
});

/** Op "flow" #84 → waiting-owner with `adopt: true`, by the agent. @param {ReturnType<typeof deps>} d */
const adopt = (d) => store.applyTaskOp({ op: "flow", issue: 84, to: W, adopt: true, _by: "main" }, NOW, {}, d); // prettier-ignore
/** The owner's pick `label` on the open card. @param {string} label @param {ReturnType<typeof deps>} d */
function pick(label, d) {
  const c = store.openWaitCard(board(), 84);
  assert.ok(c);
  return store.applyTaskOp({ op: "update", id: c.id, answer: label }, NOW, OWNER, d);
}

/** @type {[string, Parameters<typeof deps>[0], RegExp][]} */
const REFUSED = [
  ["no open PR into the target cites the issue", { prs: PRS.slice(1, 3) }, /needs an open pull request into main that cites #84/], // prettier-ignore
  ["the push-to-main way", { way: "push-to-main" }, /pushes to main/],
  ["a workspace of 2 repos", { repos: 2 }, /2 or more/],
];
for (const [name, o, why] of REFUSED) {
  test(`adopt is refused with ${name}; nothing changes`, () => {
    const before = raw();
    const r = adopt(deps(o));
    assert.match(r.error ?? "", why);
    assert.match(r.error ?? "", /nothing changed/);
    assert.equal(raw(), before);
  });
}

test("adopt opens the card with the open PRs into the target that cite the issue, lowest first; a PR into another branch is not listed", () => {
  /** @type {string[][]} */ const calls = [];
  const r = adopt(deps({ calls }));
  assert.equal(r.error, undefined);
  assert.equal(state().at, W);
  assert.deepEqual(
    state().adoptAsk?.prs.map((p) => p.number),
    [9, 12],
  );
  assert.ok(calls[0]?.includes("--base") && calls[0].includes("main") && calls[0].includes("open"));
  const c = store.openWaitCard(board(), 84);
  assert.match(c?.title ?? "", /^#84 has open pull requests into main that cite it \(from Build\)/);
  assert.equal(c?.findings, "Open pull requests into main:\n#9 fix: part one (#84) (fix/84-a)\n#12 fix: part two (fix/84-b)"); // prettier-ignore
  assert.deepEqual((c?.options ?? []).map((o) => (typeof o === "string" ? o : o.label)), ["Adopt, How far: merged", "No"]); // prettier-ignore
});

test("the adopt card of a pr-into-develop project offers every stop that reaches the merge", () => {
  const ask = { target: "develop", prs: [{ number: 9, title: "x", headRefName: "b" }], stops: ["merged", "pr-main", "merged-main"] }; // prettier-ignore
  const s = /** @type {WaitFlow} */ ({ issue: "84", at: W, from: "plan", triage: 0, fix: 0, adoptAsk: ask }); // prettier-ignore
  assert.deepEqual(adoptOptions(s)?.map((o) => o.label), ["Adopt, How far: merged", "Adopt, How far: pull request to main opened", "Adopt, How far: merged to main", "No"]); // prettier-ignore
});

test("the move to Publish is refused without the pick: the agent's op, and the machine for an answered wait with no stop picked", () => {
  adopt(deps());
  const before = raw();
  const r = store.applyTaskOp(
    { op: "flow", issue: 84, to: "publish", _by: "main" },
    NOW,
    {},
    deps(),
  );
  assert.match(r.error ?? "", /refused/);
  assert.equal(raw(), before);
  const answered = { ...state(), wait: { card: "x", answered: true } };
  assert.match(move(answered, "publish").error ?? "", /move to "publish" refused/);
});

test("the pick sets How far in the body and on the board, marks `adopted`, and the same task is at Publish", () => {
  adopt(deps());
  /** @type {string[][]} */ const calls = [];
  const r = pick("Adopt, How far: merged", deps({ calls }));
  assert.equal(r.error, undefined);
  const edit = calls.find((a) => a[1] === "edit");
  assert.deepEqual(edit?.slice(0, 6), ["issue", "edit", "84", "-R", "alpha-site/issues", "--body"]);
  assert.equal(edit?.[6], "What: a thing\nHow far: merged, as the owner confirmed\nProof: the page"); // prettier-ignore
  const t = board().find((x) => x.kind === "flow");
  assert.equal(t?.id, "t1");
  assert.equal(state().at, "publish");
  // The pull requests the owner saw on the card, lowest first.
  assert.deepEqual(state().adopted, [9, 12]);
  assert.equal(state().adoptAsk, undefined);
  assert.equal(issueStop(board(), 84), "merged");
  // #278: the flow's saved stop follows the pick, so it, not an older card, is what issueStop reads.
  assert.equal(state().howFar, "merged");
});

test("No sends the issue back to its step, nothing adopted", () => {
  adopt(deps());
  assert.equal(pick("No", deps()).error, undefined);
  assert.equal(state().at, "build");
  assert.equal(state().adopted, undefined);
});

test("a failed body write moves nothing and the card stays open", () => {
  adopt(deps());
  const before = raw();
  const fail = () => {
    throw new Error("HTTP 403");
  };
  const r = pick("Adopt, How far: merged", deps({ edit: fail }));
  assert.match(r.error ?? "", /card stays open: How far "merged" could not be written into issue #84: HTTP 403/); // prettier-ignore
  assert.equal(raw(), before);
  assert.ok(store.openWaitCard(board(), 84));
});

test("the pick leaves a fenced How far line alone and adds one the reader reads", () => {
  adopt(deps());
  const fenced = "What: a thing\n```\nHow far: commit\n```\nProof: the page";
  /** @type {string[][]} */ const calls = [];
  assert.equal(pick("Adopt, How far: merged", deps({ calls, body: fenced })).error, undefined);
  const written = calls.find((a) => a[1] === "edit")?.[6];
  assert.equal(written, `${fenced}\n\nHow far: merged, as the owner confirmed\n`);
  assert.equal(state().at, "publish");
});

test("a body that cannot read as the picked stop is not written; the card stays open", () => {
  adopt(deps());
  const before = raw();
  // An open fence at the end: the added line would be inside it too.
  const open = "What: a thing\n```\nHow far: commit";
  /** @type {string[][]} */ const calls = [];
  const r = pick("Adopt, How far: merged", deps({ calls, body: open }));
  assert.match(r.error ?? "", /card stays open: How far "merged" could not be written into issue #84: the body would not read as "How far: merged"/); // prettier-ignore
  assert.equal(
    calls.find((a) => a[1] === "edit"),
    undefined,
  );
  assert.equal(raw(), before);
  assert.ok(store.openWaitCard(board(), 84));
});

test("a return to Design drops the adopted list; Publish's waits and Fix keep it", () => {
  const cur = /** @type {import("../../../lib/types.js").FlowState} */ ({ issue: "84", at: "publish", triage: 0, fix: 0, prFix: 0, adopted: [9] }); // prettier-ignore
  const to = (/** @type {import("../../../lib/types.js").FlowState} */ s, /** @type {string} */ at) => flowRules(s, move(s, at), "84").state; // prettier-ignore
  assert.equal(to(cur, "design")?.adopted, undefined);
  const fix = to(cur, "fix");
  assert.deepEqual(fix?.adopted, [9]);
  assert.deepEqual(to(/** @type {any} */ (fix), "commit")?.adopted, [9]);
  const wait = to(cur, W);
  assert.deepEqual(wait?.adopted, [9]);
  assert.equal(to(/** @type {any} */ (wait), "design")?.adopted, undefined);
});
