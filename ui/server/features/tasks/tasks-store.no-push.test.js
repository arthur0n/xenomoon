// #140: github.noAgentPush, read by the store at each op and passed to the pure flow rules.
// Each test drives the store's real ops over a temp project dir and its settings file; the
// states with a move into Publish are enumerated from flow-machine.js's table, not guessed.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined)); // puts back this run's marker; each settings write below sets it (#140)

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-no-push-")));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { REFUSAL, FLOW_VERSION } = await import("./flow-task.js");
const { FLOW_IDS, allowedMoves } = await import("./flow-machine.js");

/** @typedef {import("../../../lib/types.js").Task} Task */

const dir = path.join(scratch, ".xenomoon");
const settingsFile = path.join(dir, "settings.json");
const tasksFile = path.join(dir, "tasks.json");
// Unparseable settings text: only the one holding the word "github" may carry a block, so only it stops.
const CUT_WITH_WORD = '{ "github": { "user": "octo-cat", ';
const CUT_NO_WORD = "{ not json";

beforeEach(() => {
  rmSync(dir, { recursive: true, force: true });
  startedOn(settingsFile); // the server as started on no file (#140)
});

/** Write the project's settings file; `github` undefined → no block. @param {unknown} [github] */
function settings(github) {
  mkdirSync(dir, { recursive: true });
  const body = github === undefined ? {} : { github };
  writeFileSync(settingsFile, JSON.stringify(body));
  startedOn(settingsFile); // the server as started on it (#140)
}
/** @param {boolean} [noAgentPush] */
const gh = (noAgentPush) => ({ user: "octo-cat", commitEmail: "dev@example.invalid", noAgentPush });
const ON = () => {
  settings(gh(true));
};
const OFF = () => {
  settings(gh(false));
};
const t = (/** @type {number} */ n) => `2026-12-07T00:00:${String(n).padStart(2, "0")}.000Z`;
/** The readers of main's Publish → Waiting for the proof check (#131) for a project where it
 * passes: pr-into-main, How far merged, the PR citing the issue merged, the branch gone, no
 * deploy. No network; the gate itself is tested in tasks-store.publish.test.js.
 * @type {import("./publish-check.js").PublishDeps} */
const PUBLISHED = {
  gh: (args) => {
    // The issue is open: a first placement reads its state too (#232).
    if (args[0] === "issue") return JSON.stringify({ body: "How far: merged", state: "OPEN" });
    const n = (args[args.indexOf("--search") + 1] ?? "").split(" ")[0];
    const mergeCommit = { oid: "m".repeat(40) };
    return JSON.stringify([{ number: 7, title: `fix (#${n})`, body: "", state: "MERGED", baseRefName: "main", headRefName: `fix/${n}`, headRefOid: "h".repeat(40), mergeCommit }]); // prettier-ignore
  },
  git: () => "",
  ways: () => /** @type {const} */ ({ way: "pr-into-main", main: "main", goLive: "none" }),
  repo: () => "acme-co/acme-api",
  config: () => null,
};
/** One op "flow" through the store. @param {Record<string, unknown>} o @param {number} [n] */
const flow = (o, n = 0) =>
  store.applyTaskOp(/** @type {any} */ ({ op: "flow", why: "The owner must choose.", ...o }), t(n), {}, PUBLISHED); // prettier-ignore
/** The one flow task of a list. @param {{ list: import("../../../lib/types.js").Task[] }} r */
const flowOf = (r) => r.list.find((x) => x.kind === "flow");
/** The tasks file as stored. @returns {Task[]} */
const board = () => {
  const parsed = /** @type {unknown} */ (JSON.parse(readFileSync(tasksFile, "utf8")));
  return /** @type {Task[]} */ (parsed);
};
const OWNER_SENTENCE = /owner's in this project/;

/** The tail the tool tests pin (task-tool.flow.test.js TO_PROOF), from a flow placed at Review.
 * @param {string} issue @param {string[]} moves */
function runWalk(issue, moves) {
  const first = flow({ issue, to: "review" }, 0);
  return [first, ...moves.map((to, i) => flow({ issue, to }, i + 1))].map((r) => ({
    at: flowOf(r)?.flow?.at,
    error: r.error,
    info: r.info,
  }));
}
const TAIL = ["commit", "publish", "waiting-proof", "proof", "done"];
/** @param {string} issue */
const runTail = (issue) => runWalk(issue, TAIL);

test("noAgentPush off (false, or no github block): the tail moves exactly as today, to Done", () => {
  settings(undefined);
  const none = runTail("140");
  assert.deepEqual(
    none.map((r) => r.at),
    ["review", ...TAIL],
  );
  assert.deepEqual(
    none.map((r) => r.error),
    Array(6).fill(undefined),
  );
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  settings(gh(false));
  assert.deepEqual(runTail("140"), none);
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  settings(gh(undefined));
  assert.deepEqual(runTail("140"), none);
});

test("noAgentPush on: Commit → Publish lands in Ready, not published; the line names the owner's push", () => {
  settings(gh(true));
  const now = "2026-12-07T00:01:00.000Z";
  store.applyTaskOp({ op: "flow", issue: 140, to: "review" }, now);
  const atCommit = store.applyTaskOp({ op: "flow", issue: 140, to: "commit" }, now);
  assert.match(atCommit.info ?? "", /publish → Ready, not published, stop/);
  assert.match(atCommit.info ?? "", /waits in Ready, not published for the owner's push/);
  const r = store.applyTaskOp({ op: "flow", issue: 140, to: "publish" }, now);
  assert.equal(r.error, undefined);
  const flow = r.list.find((t) => t.kind === "flow");
  assert.equal(flow?.flow?.at, "ready-not-published");
  assert.equal(
    flow?.title,
    "#140 · Ready, not published · triage 0/2 · fix 0/3 · placed at Review",
  );
  // Again from the wait: still no Publish; op "next" says the same.
  const again = store.applyTaskOp({ op: "flow", issue: 140, to: "publish" }, now);
  assert.equal(again.list.find((t) => t.kind === "flow")?.flow?.at, "ready-not-published");
  const next = store.applyTaskOp({ op: "next", issue: 140 }, now);
  assert.match(next.info ?? "", /is at Ready, not published.*the owner's push/);
});

test("noAgentPush is read at each op: turning it on between two moves applies without a restart", () => {
  settings(gh(false));
  const now = "2026-12-07T00:02:00.000Z";
  store.applyTaskOp({ op: "flow", issue: 141, to: "commit" }, now);
  settings(gh(true));
  const r = store.applyTaskOp({ op: "flow", issue: 141, to: "publish" }, now);
  assert.equal(r.list.find((t) => t.kind === "flow")?.flow?.at, "ready-not-published");
});

test("noAgentPush on: a new flow placed at Publish starts in Ready, not published", () => {
  settings(gh(true));
  const r = store.applyTaskOp(
    { op: "flow", issue: 142, to: "publish" },
    "2026-12-07T00:03:00.000Z",
  );
  assert.equal(r.list.find((t) => t.kind === "flow")?.flow?.at, "ready-not-published");
});

test("a broken github block refuses op flow and op next with the reason; nothing is moved", () => {
  settings(gh(false));
  const now = "2026-12-07T00:04:00.000Z";
  store.applyTaskOp({ op: "flow", issue: 143, to: "commit" }, now);
  settings({ ...gh(true), noAgentPush: "yes" });
  for (const op of [
    { op: "flow", issue: 143, to: "publish" },
    { op: "next", issue: 143 },
  ]) {
    const r = store.applyTaskOp(op, now);
    assert.match(r.error ?? "", REFUSAL);
    assert.match(r.error ?? "", /project settings cannot be read: .*github\.noAgentPush/);
    assert.equal(r.list.find((t) => t.kind === "flow")?.flow?.at, "commit");
  }
});

// ---- Behaviour 1: no operation leaves an issue IN Publish while the flag is on ----

const HOLDS = ["needs-information", "waiting-owner", "waiting-issue"];
/** How each source state is reached: real moves with the flag off, or a hand-written title
 * (the state a legacy board holds). Keys are `at`, or `at|from` for a state that holds one. */
/** @type {Record<string, { moves?: string[], legacy?: string }>} */
const SOURCES = {
  commit: { moves: ["commit"] },
  "ready-not-published": { moves: ["commit", "publish", "ready-not-published"] },
  "waiting-owner|publish": { moves: ["commit", "publish", "waiting-owner"] },
  "waiting-owner|": { legacy: "Waiting for the owner" },
  "needs-information|publish": { legacy: "Needs information (from Publish)" },
  "needs-information|": { legacy: "Needs information" },
  "waiting-issue|publish": { legacy: "Waiting issue #2 (from Publish)" },
  "waiting-issue|": { legacy: "Waiting issue #2" },
};

test("noAgentPush on: the states with a move into Publish are the eight this suite drives", () => {
  const into = [];
  for (const at of FLOW_IDS)
    for (const from of HOLDS.includes(at) ? [undefined, "publish"] : [undefined]) {
      const state = { issue: "1", at, triage: 0, fix: 0, ...(from ? { from } : {}) };
      if (allowedMoves(state).includes("publish"))
        into.push(HOLDS.includes(at) ? `${at}|${from ?? ""}` : at);
    }
  assert.deepEqual(into.sort(), Object.keys(SOURCES).sort());
});

/** Bring `issue` to a source state with the flag off; the stored flow task before the move.
 * @param {string} issue @param {{ moves?: string[], legacy?: string }} how */
function reach(issue, how) {
  OFF();
  flow({ issue, to: "review" });
  for (const to of how.moves ?? []) flow({ issue, to });
  if (how.legacy) {
    const list = board().map((x) => {
      if (x.kind !== "flow") return x;
      const { flow: _gone, ...rest } = x;
      return { ...rest, title: `#${issue} · ${how.legacy} · triage 0/2 · fix 0/3` };
    });
    writeFileSync(tasksFile, JSON.stringify(list, null, 2) + "\n");
  }
  if (how.legacy?.startsWith("Waiting for") || how.moves?.at(-1) === "waiting-owner")
    answerWait(issue);
  const found = board().find((x) => x.kind === "flow");
  assert.ok(found);
  return found;
}

/** The issue's wait card answered, so the issue may leave the wait by op "flow". Since #153 the
 * owner's pick makes the move itself; this suite drives the move into Publish, so the answered wait
 * is written as a pick whose own move was refused leaves it (card done, `wait.answered`).
 * A legacy wait has no card yet: the first refused move opens it. @param {string} issue */
function answerWait(issue) {
  if (!store.openWaitCard(board(), issue)) flow({ issue, to: "publish" });
  const card = store.openWaitCard(board(), issue);
  assert.ok(card, `#${issue} has a wait card`);
  const list = board().map((x) => {
    if (x.id === card.id) return { ...x, status: "done", answer: "picked" };
    return x.kind === "flow" && x.flow ? { ...x, flow: { ...x.flow, wait: { card: card.id, answered: true } } } : x; // prettier-ignore
  });
  writeFileSync(tasksFile, JSON.stringify(list, null, 2) + "\n");
}

test("noAgentPush on: from each of those states, publish lands in Ready, not published with that state's record", () => {
  let n = 200;
  for (const [key, how] of Object.entries(SOURCES)) {
    rmSync(dir, { recursive: true, force: true });
    const issue = String(n++);
    const before = reach(issue, how);
    ON();
    const r = flow({ issue, to: "publish" }, 9);
    assert.equal(r.error, undefined, key);
    const after = flowOf(r);
    const was = before.flow ?? { issue, at: "", triage: 0, fix: 0 };
    const {
      from: _from,
      wait: _wait,
      waitWhy: _why, // a move drops the wait's why (#230)
      ...kept
    } = /** @type {import("./flow-machine.js").WaitFlow} */ (was);
    assert.deepEqual(after?.flow, { ...kept, prFix: 0, at: "ready-not-published" }, key);
    const placed = was.placed ? ` · placed at ${was.placed === "review" ? "Review" : "?"}` : "";
    assert.equal(
      after?.title,
      `#${issue} · Ready, not published · triage ${was.triage}/2 · fix ${was.fix}/3${placed}`,
      key,
    );
    assert.equal(after?.id, before.id, key);
    assert.deepEqual(board(), r.list, `${key}: the stored board is the reply's list`);
  }
});

test("noAgentPush on: the record the flag leaves equals the one the normal way (Publish, then Ready) leaves", () => {
  OFF();
  flow({ issue: 150, to: "review" });
  flow({ issue: 150, to: "commit" });
  flow({ issue: 150, to: "publish" });
  const normal = flowOf(flow({ issue: 150, to: "ready-not-published" }));
  rmSync(dir, { recursive: true, force: true });
  OFF();
  flow({ issue: 150, to: "review" });
  flow({ issue: 150, to: "commit" });
  ON();
  const viaFlag = flowOf(flow({ issue: 150, to: "publish" }));
  assert.deepEqual({ ...viaFlag, id: "", updatedAt: "" }, { ...normal, id: "", updatedAt: "" });
});

test("noAgentPush on: a flow placed at Publish is stored in Ready, not published, with today's record", () => {
  ON();
  const r = flow({ issue: 151, to: "publish" });
  assert.equal(r.error, undefined);
  const task = flowOf(r);
  // Pinned as built: `placed` keeps the step the flow was asked to start at (Publish).
  assert.deepEqual(task?.flow, {
    issue: "151",
    at: "ready-not-published",
    triage: 0,
    fix: 0,
    prFix: 0,
    placed: "publish",
    v: FLOW_VERSION,
  });
  assert.equal(
    task?.title,
    "#151 · Ready, not published · triage 0/2 · fix 0/3 · placed at Publish",
  );
  assert.match(r.info ?? "", OWNER_SENTENCE);
});

test("noAgentPush on: the owner sentence is on the line at Commit and in Ready, not published, and at no other step", () => {
  ON();
  const lines = /** @type {Record<string, string>} */ ({});
  lines.review = flow({ issue: 152, to: "review" }).info ?? "";
  lines.commit = flow({ issue: 152, to: "commit" }).info ?? "";
  lines.ready = flow({ issue: 152, to: "publish" }).info ?? "";
  lines.next = store.applyTaskOp({ op: "next", issue: 152 }, t(0)).info ?? "";
  lines.fix = flow({ issue: 153, to: "fix" }).info ?? "";
  assert.doesNotMatch(lines.review ?? "", OWNER_SENTENCE);
  assert.doesNotMatch(lines.fix ?? "", OWNER_SENTENCE);
  for (const k of ["commit", "ready", "next"]) assert.match(lines[k] ?? "", OWNER_SENTENCE, k);
  OFF();
  const off = flow({ issue: 154, to: "commit" }).info ?? "";
  assert.doesNotMatch(off, OWNER_SENTENCE);
});

test("CURRENT RULE (today's build, the owner decides later how it is closed): with noAgentPush on, publish from Ready, not published lands back in Ready, not published", () => {
  OFF();
  for (const to of ["review", "commit", "publish", "ready-not-published"]) flow({ issue: 155, to });
  ON();
  const before = flowOf(flow({ issue: 155, to: "ready-not-published" }));
  const r = flow({ issue: 155, to: "publish" }, 5);
  assert.equal(r.error, undefined);
  assert.deepEqual(flowOf(r)?.flow, before?.flow);
  assert.equal(flowOf(r)?.flow?.at, "ready-not-published");
  assert.match(r.info ?? "", OWNER_SENTENCE);
});

// ---- Behaviour 2: the setting is read per operation; a broken block refuses ----

test("noAgentPush is read at every op: off, then on, then the block removed, then no file", () => {
  OFF();
  flow({ issue: 160, to: "commit" });
  flow({ issue: 161, to: "commit" });
  flow({ issue: 162, to: "commit" });
  flow({ issue: 163, to: "commit" });
  assert.equal(flowOf(flow({ issue: 160, to: "publish" }))?.flow?.at, "publish");
  ON();
  const on = flow({ issue: 161, to: "publish" });
  assert.equal(on.list.find((x) => x.flow?.issue === "161")?.flow?.at, "ready-not-published");
  settings(undefined);
  const gone = flow({ issue: 162, to: "publish" });
  assert.equal(gone.list.find((x) => x.flow?.issue === "162")?.flow?.at, "publish");
  ON();
  rmSync(settingsFile);
  startedOn(settingsFile); // the server as started on no file (#140)
  const none = flow({ issue: 163, to: "publish" });
  assert.equal(none.list.find((x) => x.flow?.issue === "163")?.flow?.at, "publish");
});

const BROKEN = /** @type {[string, () => void, RegExp][]} */ ([
  [
    "invalid JSON",
    () => {
      writeFileSync(settingsFile, CUT_WITH_WORD);
    },
    /not valid JSON/,
  ],
  [
    'noAgentPush: "yes"',
    () => {
      settings({ ...gh(true), noAgentPush: "yes" });
    },
    /github\.noAgentPush/,
  ],
  [
    "a block without user",
    () => {
      settings({ commitEmail: "dev@example.invalid", noAgentPush: true });
    },
    /github\.user/,
  ],
]);

test("a broken github block refuses op flow, op next and the slice op, naming the settings file; the board file is untouched", () => {
  OFF();
  flow({ issue: 170, to: "commit" });
  for (const [name, breakIt, why] of BROKEN) {
    breakIt();
    const stored = readFileSync(tasksFile, "utf8");
    for (const o of [
      { op: "flow", issue: 170, to: "publish" },
      { op: "flow", issue: 171, to: "publish" },
      { op: "flow", issue: 170, slice: 1 },
      { op: "next", issue: 170 },
      { op: "next" },
    ]) {
      const label = `${name}: ${JSON.stringify(o)}`;
      const r = store.applyTaskOp(/** @type {any} */ (o), t(1));
      assert.match(r.error ?? "", REFUSAL, label);
      assert.ok((r.error ?? "").includes(settingsFile), `${label}: names ${settingsFile}`);
      assert.match(r.error ?? "", why, label);
      assert.equal(readFileSync(tasksFile, "utf8"), stored, `${label}: the board file changed`);
      assert.deepEqual(r.list, JSON.parse(stored), `${label}: the reply's list`);
    }
  }
});

test("an unparseable settings file without the word github is no block: Publish is entered as with no settings", () => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(settingsFile, CUT_NO_WORD);
  const r = flow({ issue: 172, to: "publish" });
  assert.equal(r.error, undefined);
  assert.equal(r.list.find((x) => x.flow?.issue === "172")?.flow?.at, "publish");
});

// ---- Behaviour 3: the off switch is exact ----

/** Review → Fix → Commit → Fix → Commit → Publish → Ready → Publish → Proof failed → Fix (only
 * Review → Fix counted, #217), two more Fix rounds, a fourth (over budget) and moves the machine refuses. */
const REJECT_WALK = [
  "fix",
  "commit",
  "fix",
  "commit",
  "publish",
  "ready-not-published",
  "publish",
  "waiting-proof",
  "proof",
  "proof-failed",
  "fix",
  "fix",
  "fix",
  "fix",
  "proof",
  "design",
];

test("noAgentPush off is exact: the reject path to Fix gives the same states, replies and lines with no file, no block, false and an absent key", () => {
  rmSync(dir, { recursive: true, force: true });
  const variants = /** @type {[string, () => void][]} */ ([
    ["no file", () => {}],
    [
      "no block",
      () => {
        settings(undefined);
      },
    ],
    [
      "noAgentPush false",
      () => {
        settings(gh(false));
      },
    ],
    [
      "key absent",
      () => {
        settings(gh(undefined));
      },
    ],
  ]);
  /** @type {ReturnType<typeof runWalk> | undefined} */
  let first;
  for (const [name, set] of variants) {
    rmSync(dir, { recursive: true, force: true });
    set();
    const got = runWalk("180", REJECT_WALK);
    if (!first) {
      first = got;
      assert.deepEqual(
        got.map((r) => r.at),
        [
          "review",
          "fix",
          "commit",
          "fix",
          "commit",
          "publish",
          "ready-not-published",
          "publish",
          "waiting-proof",
          "proof",
          "proof-failed",
          "fix",
          "fix",
          "fix",
          "waiting-owner",
          "waiting-owner",
          "waiting-owner",
        ],
      );
      assert.deepEqual(
        got.map((r) => r.error !== undefined),
        got.map((_, i) => i >= 14),
      );
    }
    assert.deepEqual(got, first, name);
  }
});

test("noAgentPush on: a wait entered from Publish offers the hold's name, and the owner's pick lands there (#153)", () => {
  OFF();
  for (const to of ["review", "commit", "publish"]) flow({ issue: 180, to });
  ON();
  assert.equal(flow({ issue: 180, to: "waiting-owner" }).error, undefined);
  const card = store.openWaitCard(board(), 180);
  const labels = (card?.options ?? []).map((o) => (typeof o === "string" ? o : o.label));
  assert.ok(labels.includes("Go on at Ready, not published"), labels.join(" | "));
  assert.ok(!labels.includes("Go on at Publish"), labels.join(" | "));
  const pick = { op: "update", id: card?.id, answer: "Go on at Ready, not published" };
  const r = store.applyTaskOp(pick, t(9), { by: "owner" }, PUBLISHED);
  assert.equal(r.error, undefined);
  assert.equal(board().find((x) => x.kind === "flow")?.flow?.at, "ready-not-published");
});
