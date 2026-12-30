// The weekly card on the project server (#326 slices 1-2): the hand-over route takes one card once
// and refuses another project's; only the owner's button answers it; the button files only the
// ticked findings, each issue with no hole detail and on the board at Screening; a saved issue
// number is never filed again. GAME_DIR is one temp project; no test reaches GitHub (fake filing).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";

const scratch = realpathSync(testTempDir("xeno-weekly-"));
process.env.GAME_DIR = scratch;
const store = await import("./tasks-store.js");
const { fileCard, issueFields, resumeInterrupted, takeCard, weeklyAnswer, CLOSED_NOTE, INTERRUPTED_NOTE } = await import("./weekly-card.js"); // prettier-ignore
const { fileWeekly, findingsDestination, issuekitNew, makeWeeklyCardPost, repoVisibility, resumeWeeklyCards, OTHER_REPO_NOTE } = await import("./weekly-card.run.js"); // prettier-ignore
const { titleError, TITLE_MAX } = await import("../../cli/issuekit-issue.js");
const { projectCode, readFilings } = await import("../../cli/weekly-filings.js");
const CODE = projectCode(scratch);
const { findingTitle, NO_FINDINGS_REPO } = await import("../../../lib/weekly-card.js");

test("a private project's card files its issues from that project's folder only, so with its own login (fake spawn)", async () => {
  /** @type {{ args: string[], cwd: unknown }[]} */
  const runs = [];
  const fakeSpawn = /** @type {typeof import("node:child_process").spawn} */ (/** @type {unknown} */ ((/** @type {string} */ _cmd, /** @type {string[]} */ args, /** @type {{ cwd?: unknown }} */ opts) => {
    runs.push({ args, cwd: opts.cwd });
    const child = Object.assign(new EventEmitter(), { stdout: Object.assign(new EventEmitter(), { setEncoding: () => child.stdout }), stdin: { end: () => {} } }); // prettier-ignore
    setImmediate(() => {
      child.stdout.emit("data", "https://github.com/acme/alpha-app/issues/7\n");
      child.emit("close", 0);
    });
    return child;
  })); // prettier-ignore
  assert.equal(await issuekitNew("/fake/alpha-app", "acme/y", fakeSpawn)("Security hole 1 of the weekly review of 2026-12-28 (low)", { whatHappened: "x" }), 7); // prettier-ignore
  assert.deepEqual(
    runs.map((r) => r.cwd),
    ["/fake/alpha-app"],
  );
  assert.ok(runs[0]?.args.includes("new"));
  const at = runs[0]?.args.indexOf("--repo") ?? -1;
  assert.equal(runs[0]?.args[at + 1], "acme/y", "files into exactly the repo resolved before");
});

const NOW = "2026-12-29T00:00:00.000Z";
/** @type {import("../../../lib/weekly-card.js").WeeklyCard} */
const CARD = {
  id: `weekly-2026-12-28T10-00-00-000Z-framework-${CODE}`,
  run: "2026-12-28",
  report: "~/.xenomoon/mac-check/report-2026-12-28T10-00-00.000Z.txt",
  findings: [
    { n: 1, severity: "high", kind: "hole" },
    { n: 3, severity: "low", kind: "hole" },
  ],
};
const OWNER = /** @type {const} */ ({ by: "owner" });
/** The private files' folder of the current test (never the owner's home). */
let priv = testTempDir("xeno-weekly-private-");

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  priv = testTempDir("xeno-weekly-private-");
});

/** A destination read with no GitHub: no findings repo, the issues repo `acme/x` with visibility
 * `seen`. @param {"public" | "private" | null} seen @param {string | null} [findings] */
const repos = (seen, findings = null) => ({ findingsRepo: () => findings, issuesRepo: () => "acme/x", visibility: () => seen }); // prettier-ignore

/** POST `body` to the route; the answer's code and body. `o` replaces the private folder, the
 * board write or the destination read (default: a private issues repo). @param {unknown} body
 * @param {{ dir?: string, writeBoard?: (list: import("../../../lib/types.js").Task[]) => void, destination?: ReturnType<typeof repos> }} [o] */
async function postCard(body, o = {}) {
  const route = makeWeeklyCardPost({ projectDir: scratch, broadcast: () => {}, now: () => NOW, dir: priv, destination: repos("private"), ...o }); // prettier-ignore
  const req = new EventEmitter();
  /** @type {{ code: number, body: unknown }} */
  const out = { code: 0, body: null };
  const done = new Promise((resolve) => {
    const res = {
      writeHead: (/** @type {number} */ code) => (out.code = code),
      end: (/** @type {string} */ text) => {
        out.body = JSON.parse(text);
        resolve(undefined);
      },
    };
    route(/** @type {never} */ (req), /** @type {never} */ (res));
  });
  req.emit("data", Buffer.from(JSON.stringify(body)));
  req.emit("end");
  await done;
  return out;
}

/** The board's one weekly card. */
const cardOnBoard = () => store.readTasks().find((t) => t.weekly);

test("the route takes the card once and refuses a card for another project", async () => {
  assert.equal((await postCard({ project: "/fake/other", card: CARD })).code, 409);
  assert.equal(store.readTasks().length, 0);
  assert.deepEqual(await postCard({ project: scratch, card: CARD }), { code: 200, body: { ok: true, taken: true } }); // prettier-ignore
  assert.deepEqual(await postCard({ project: scratch, card: CARD }), { code: 200, body: { ok: true, taken: false } }); // prettier-ignore
  const board = store.readTasks();
  assert.equal(board.length, 1);
  assert.equal(board[0]?.title, "Weekly review of 2026-12-28: 2 new findings");
  assert.equal(board[0]?.owner, "user");
});

test("a card with an extra property, a bad severity, a wrong report place or too many findings is refused whole (400)", async () => {
  const bad = [
    { ...CARD, note: "fake hole text" },
    { ...CARD, findings: [{ n: 1, severity: "high", kind: "hole", title: "fake hole text" }] },
    { ...CARD, findings: [{ n: 1, severity: "fakehole", kind: "hole" }] },
    { ...CARD, report: "~/fake/hole-text.txt" },
    { ...CARD, id: "weekly-fake-hole-text" },
    { ...CARD, findings: Array.from({ length: 201 }, (_, i) => ({ n: i + 1, severity: "low", kind: "hole" })) }, // prettier-ignore
  ];
  for (const card of bad)
    assert.deepEqual(await postCard({ project: scratch, card }), { code: 400, body: { ok: false, error: "not a weekly card" } }); // prettier-ignore
  assert.deepEqual(store.readTasks(), []);
  assert.deepEqual(readFilings(priv, scratch).taken, []);
});

test("a card of another project (another code in its id) is refused by this project's server (409)", async () => {
  const card = { ...CARD, id: CARD.id.replace(/-[0-9a-f]{12}$/, "-000000000000") };
  assert.equal((await postCard({ project: scratch, card })).code, 409);
  assert.deepEqual(store.readTasks(), []);
});

test("an alert or an old package goes only on a private project's card; a package name must be an npm name", async () => {
  const project = { ...CARD, id: CARD.id.replace("-framework-", "-project-"), findings: [{ n: 4, kind: "alert" }, { n: 5, kind: "package", name: "@acme/x-y" }] }; // prettier-ignore
  assert.equal((await postCard({ project: scratch, card: { ...project, findings: [{ n: 5, kind: "package", name: "fake hole text" }] } })).code, 400); // prettier-ignore
  assert.equal((await postCard({ project: scratch, card: { ...CARD, findings: [{ n: 4, kind: "alert" }] } })).code, 400, "no alert on the framework's card"); // prettier-ignore
  assert.equal((await postCard({ project: scratch, card: project })).code, 200);
  const titles = (cardOnBoard()?.weekly?.findings ?? []).map((f) => findingTitle("2026-12-28", f));
  assert.deepEqual(titles, ["Dependabot alert 4 of the weekly review of 2026-12-28", "Old package @acme/x-y of the weekly review of 2026-12-28"]); // prettier-ignore
});

test("an id with a source word the hub does not make is refused", async () => {
  const card = { ...CARD, id: "weekly-2026-12-28T10-00-00-000Z-fakeholetext" };
  assert.equal((await postCard({ project: scratch, card })).code, 400);
  assert.deepEqual(store.readTasks(), []);
});

test("a card with a repeated finding number is refused", async () => {
  const card = { ...CARD, findings: [{ n: 1, severity: "high", kind: "hole" }, { n: 1, severity: "low", kind: "hole" }] }; // prettier-ignore
  assert.equal((await postCard({ project: scratch, card })).code, 400);
  assert.deepEqual(store.readTasks(), []);
});

test("a board write that fails answers not ok, keeps no id, and the same card is taken next time", async () => {
  const fail = () => {
    throw new Error("fake board write failure");
  };
  assert.deepEqual(await postCard({ project: scratch, card: CARD }, { writeBoard: fail }), { code: 200, body: { ok: false, error: "the board could not be written" } }); // prettier-ignore
  assert.deepEqual(readFilings(priv, scratch).taken, []);
  assert.equal(cardOnBoard(), undefined);
  assert.deepEqual(await postCard({ project: scratch, card: CARD }), { code: 200, body: { ok: true, taken: true } }); // prettier-ignore
  assert.ok(cardOnBoard());
});

test("a private save that fails after the board write answers ok; the board then refuses the same id", async () => {
  const file = path.join(testTempDir("xeno-weekly-notdir-"), "a-file");
  writeFileSync(file, "");
  const broken = path.join(file, "dir"); // a folder under a file: every save fails
  assert.deepEqual(await postCard({ project: scratch, card: CARD }, { dir: broken }), { code: 200, body: { ok: true, taken: true } }); // prettier-ignore
  assert.deepEqual(await postCard({ project: scratch, card: CARD }, { dir: broken }), { code: 200, body: { ok: true, taken: false } }); // prettier-ignore
  assert.equal(store.readTasks().filter((t) => t.weekly).length, 1);
  resumeWeeklyCards(() => {}, priv);
  assert.deepEqual(
    readFilings(priv, scratch).taken,
    [CARD.id],
    "the id is saved at the server's start",
  );
});

test("a card the owner closed and removed is not put back by the same card again", async () => {
  await postCard({ project: scratch, card: CARD });
  const id = cardOnBoard()?.id ?? "";
  store.applyTaskOp({ op: "update", id, answer: "Close, file nothing" }, NOW, OWNER);
  store.applyTaskOp({ op: "remove", id }, NOW, OWNER);
  assert.equal(cardOnBoard(), undefined);
  assert.deepEqual(await postCard({ project: scratch, card: CARD }), { code: 200, body: { ok: true, taken: false } }); // prettier-ignore
  assert.equal(cardOnBoard(), undefined);
  assert.deepEqual(readFilings(priv, scratch).taken, [CARD.id]);
});

test("a server start with a card in progress puts it back to waiting; saved numbers are not filed again", async () => {
  await postCard({ project: scratch, card: CARD });
  const id = cardOnBoard()?.id ?? "";
  store.applyTaskOp({ op: "update", id, answer: "File 2 issues: hole 1, hole 3" }, NOW, OWNER);
  assert.equal(cardOnBoard()?.status, "in_progress");
  resumeWeeklyCards(() => {}, priv);
  assert.equal(cardOnBoard()?.status, "pending");
  assert.equal(cardOnBoard()?.answer, undefined);
  assert.equal(cardOnBoard()?.note, INTERRUPTED_NOTE);
  assert.equal(resumeInterrupted(store.readTasks()), null, "nothing left to resume");
});

test("only the owner's click answers the card; Close files nothing", () => {
  const { list } = takeCard([], CARD, NOW);
  const id = list[0]?.id ?? "";
  assert.match(weeklyAnswer(list, { op: "update", id, answer: "Close, file nothing" }, {})?.error ?? "", /only his click/); // prettier-ignore
  const closed = weeklyAnswer(list, { op: "update", id, answer: "Close, file nothing" }, OWNER);
  assert.equal(closed?.list[0]?.status, "done");
  assert.equal(closed?.list[0]?.note, CLOSED_NOTE);
  assert.equal(closed?.weekly, undefined);
});

test("a file answer names findings of the card and marks them ticked", () => {
  const { list } = takeCard([], CARD, NOW);
  const id = list[0]?.id ?? "";
  assert.match(weeklyAnswer(list, { op: "update", id, answer: "File 1 issue: hole 2" }, OWNER)?.error ?? "", /tick findings/); // prettier-ignore
  assert.match(weeklyAnswer(list, { op: "update", id, answer: "File 1 issue: alert 3" }, OWNER)?.error ?? "", /tick findings/, "a hole's number is not an alert's"); // prettier-ignore
  const filing = weeklyAnswer(list, { op: "update", id, answer: "File 1 issue: hole 3" }, OWNER);
  assert.equal(filing?.weekly, id);
  assert.deepEqual(filing?.list[0]?.weekly?.ticked, ["hole 3"]);
});

/** A waiting card whose record holds issue 77 for finding 1 (not on the board, not saved privately),
 * answered `answer` by the owner. */
function numberedAnswer(/** @type {string} */ answer) {
  const first = /** @type {import("../../../lib/types.js").Task} */ (takeCard([], CARD, NOW).list[0]); // prettier-ignore
  const waiting = { ...first, weekly: { ...CARD, filed: { "hole 1": 77 } } };
  return weeklyAnswer([waiting], { op: "update", id: waiting.id, answer }, OWNER);
}

test("Close on a card with a filed number first puts that issue on the board and saves it; nothing new is filed", async () => {
  const res = numberedAnswer("Close, file nothing");
  assert.equal(res?.weekly, res?.list[0]?.id);
  const m = memory([], { card: res?.list[0] });
  assert.deepEqual(await fileCard(m.deps), { filed: [77], stopped: false });
  assert.deepEqual(m.started, [77]);
  assert.deepEqual(m.saved, { [`${CARD.id}#hole 1`]: 77 });
  assert.equal(m.filedCalls.length, 0);
  assert.equal(m.card().status, "done");
  assert.ok(m.card().note?.startsWith(CLOSED_NOTE));
});

test("File on a card with a filed number finishes that issue first, then files the ticked one", async () => {
  const res = numberedAnswer("File 1 issue: hole 3");
  assert.deepEqual(res?.list[0]?.weekly?.ticked, ["hole 1", "hole 3"]);
  const m = memory([], { card: res?.list[0] });
  assert.deepEqual(await fileCard(m.deps), { filed: [77, 101], stopped: false });
  assert.deepEqual(m.started, [77, 101]);
  assert.deepEqual(m.filedCalls.map((c) => c.title), ["Security hole 3 of the weekly review of 2026-12-28 (low)"]); // prettier-ignore
  assert.deepEqual(m.saved, { [`${CARD.id}#hole 1`]: 77, [`${CARD.id}#hole 3`]: 101 });
});

/** fileCard deps over an in-memory card and filings; `fail` makes the filing of that number throw.
 * `saveFails`: the private save fails; `card` starts from that card.
 * @param {number[]} ticked @param {{ saved?: Record<string, number>, fail?: number, saveFails?: boolean, card?: import("../../../lib/types.js").Task }} [o] */
function memory(ticked, o = {}) {
  const first = takeCard([], CARD, NOW).list[0];
  let card = o.card ?? /** @type {import("../../../lib/types.js").Task} */ ({ ...first, status: "in_progress", weekly: { ...CARD, ticked: ticked.map((n) => `hole ${n}`) } }); // prettier-ignore
  const saved = { ...o.saved };
  /** @type {{ title: string, fields: { whatHappened: string } }[]} */
  const filedCalls = [];
  /** @type {number[]} */
  const started = [];
  /** The card's numbers each time the private save is asked. @type {Record<string, number>[]} */
  const onCardAtSave = [];
  let next = 100;
  /** @type {import("./weekly-card.js").FileDeps} */
  const deps = {
    card: () => card,
    update: (fn) => {
      card = fn(card);
    },
    filed: (key) => saved[key],
    saveFiled: (key, issue) => {
      onCardAtSave.push({ ...card.weekly?.filed });
      return !o.saveFails && ((saved[key] = issue), true);
    },
    fileIssue: (title, fields) => {
      filedCalls.push({ title, fields });
      if (title.includes(`hole ${String(o.fail)} `))
        return Promise.reject(new Error("fake gh down"));
      return Promise.resolve((next += 1));
    },
    onBoard: (issue) => started.includes(issue),
    startFlow: (issue) => {
      started.push(issue);
      return undefined;
    },
  };
  return { deps, filedCalls, started, saved, onCardAtSave, card: () => card };
}

test("the button files only the ticked findings; an unticked one is never filed", async () => {
  const m = memory([3]);
  assert.deepEqual(await fileCard(m.deps), { filed: [101], stopped: false });
  assert.deepEqual(m.filedCalls.map((c) => c.title), ["Security hole 3 of the weekly review of 2026-12-28 (low)"]); // prettier-ignore
  assert.deepEqual(m.started, [101]);
  assert.equal(m.card().status, "done");
  assert.deepEqual(m.card().weekly?.filed, { "hole 3": 101 });
});

test("a hole's issue title and body hold only its number, severity and where the report is", async () => {
  const m = memory([1]);
  await fileCard(m.deps);
  assert.deepEqual(m.filedCalls, [{
    title: "Security hole 1 of the weekly review of 2026-12-28 (high)",
    fields: { whatHappened: `Security hole 1 of the weekly review of 2026-12-28 (high). Its text is only in the private report on the owner's Mac: ${CARD.report}` }, // prettier-ignore
  }]); // prettier-ignore
});

test("a second try after a saved issue number files nothing new: it only puts that issue on the board", async () => {
  const m = memory([1, 3], { fail: 3 });
  assert.deepEqual(await fileCard(m.deps), { filed: [101], stopped: true });
  assert.equal(m.card().status, "pending");
  assert.equal(m.card().answer, undefined);
  assert.match(m.card().note ?? "", /^Filing stopped after 1 of 2\./);
  const again = memory([1, 3], { saved: { ...m.saved, [`${CARD.id}#hole 3`]: 205 } });
  assert.deepEqual(await fileCard(again.deps), { filed: [101, 205], stopped: false });
  assert.equal(again.filedCalls.length, 0, "no issue is filed twice");
  assert.deepEqual(again.started, [101, 205]);
});

test("a number whose private save failed stays on the card; the retry files nothing new and saves it", async () => {
  const m = memory([1], { saveFails: true });
  assert.deepEqual(await fileCard(m.deps), { filed: [], stopped: true });
  assert.deepEqual(m.onCardAtSave, [{ "hole 1": 101 }], "on the card before the private save is tried"); // prettier-ignore
  assert.deepEqual(m.card().weekly?.filed, { "hole 1": 101 });
  assert.deepEqual(m.saved, {});
  const again = memory([1], { card: { ...m.card(), status: "in_progress" } });
  assert.deepEqual(await fileCard(again.deps), { filed: [101], stopped: false });
  assert.equal(again.filedCalls.length, 0, "no second issue");
  assert.deepEqual(again.saved, { [`${CARD.id}#hole 1`]: 101 });
});

test("fileWeekly files through the board: the issue is saved privately and on the board at Screening", async () => {
  const dir = testTempDir("xeno-weekly-filings-");
  await postCard({ project: scratch, card: CARD });
  const id = cardOnBoard()?.id ?? "";
  const answered = store.applyTaskOp(
    { op: "update", id, answer: "File 1 issue: hole 1" },
    NOW,
    OWNER,
  );
  assert.equal(answered.weekly, id);
  /** @type {string[]} */
  const titles = [];
  const fileIssue = (/** @type {string} */ title) => (titles.push(title), Promise.resolve(42));
  await fileWeekly(id, () => {}, { dir, fileIssue, destination: repos("private") });
  assert.deepEqual(readFilings(dir, scratch), { filed: { [`${CARD.id}#hole 1`]: { repo: "acme/x", issue: 42 } }, taken: [] }); // prettier-ignore
  const flow = store.readTasks().find((t) => t.kind === "flow");
  assert.equal(flow?.flow?.at, "screening");
  assert.equal(String(flow?.flow?.issue), "42");
  assert.equal(cardOnBoard()?.status, "done");
  assert.match(cardOnBoard()?.note ?? "", /^Filed #42, each on the board at Screening\.$/);
  assert.equal(titles.length, 1);
});

/** A private project's card with one old package (#326 slice 4). */
const PACKAGE_CARD = {
  ...CARD,
  id: `weekly-2026-12-28T10-00-00-000Z-project-${CODE}`,
  findings: [{ n: 1, kind: /** @type {const} */ ("package"), name: "fake-pkg" }],
};

/** File the package card answered "File 1 issue: 1" (taken while the destination was private) with
 * the destination read `destination` at the button; the titles filed, the filings, the card.
 * @param {ReturnType<typeof repos>} destination */
async function filePackage(destination) {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  priv = testTempDir("xeno-weekly-private-");
  const dir = testTempDir("xeno-weekly-filings-");
  await postCard({ project: scratch, card: PACKAGE_CARD });
  const id = store.readTasks().find((t) => t.weekly?.id === PACKAGE_CARD.id)?.id ?? "";
  store.applyTaskOp({ op: "update", id, answer: "File 1 issue: package fake-pkg" }, NOW, OWNER);
  /** @type {string[]} */
  const titles = [];
  const fileIssue = (/** @type {string} */ title) => (titles.push(title), Promise.resolve(43));
  await fileWeekly(id, () => {}, { dir, fileIssue, destination });
  const card = store.readTasks().find((t) => t.id === id);
  return { id, titles, filings: readFilings(dir, scratch), card };
}

test("the destination is the findings repo when set, read before filing", async () => {
  const got = await filePackage(repos("private", "acme/findings"));
  assert.deepEqual(got.filings.filed[`${PACKAGE_CARD.id}#package fake-pkg`], { repo: "acme/findings", issue: 43 }, "the repo it was filed in is saved with the number"); // prettier-ignore
  assert.deepEqual(got.titles, ["Old package fake-pkg of the weekly review of 2026-12-28"]);
  assert.equal(store.readTasks().find((t) => t.kind === "flow"), undefined, "no flow on this board for another repo's issue"); // prettier-ignore
  assert.equal(got.card?.status, "done");
  assert.equal(got.card?.weekly?.filedIn, "acme/findings");
  assert.match(got.card?.note ?? "", /^Filed acme\/findings#43; /);
  assert.equal(findingsDestination("/fake/alpha-app", repos("private", "acme/findings")), "acme/findings"); // prettier-ignore
  assert.equal(findingsDestination("/fake/alpha-app", repos("public", "acme/findings")), null, "a public findings repo is not used"); // prettier-ignore
});

test("an issue filed in another repo: no flow is started, and a second try files nothing", async () => {
  const m = memory([1]);
  m.deps.elsewhere = "acme/findings";
  assert.deepEqual(await fileCard(m.deps), { filed: [101], stopped: false });
  assert.deepEqual(m.started, [], "no flow on this board");
  assert.equal(m.card().weekly?.filedIn, "acme/findings");
  const again = memory([1], { saved: m.saved });
  again.deps.elsewhere = "acme/findings";
  assert.deepEqual(await fileCard(again.deps), { filed: [101], stopped: false });
  assert.equal(again.filedCalls.length, 0, "no issue is filed twice");
  assert.deepEqual(again.started, []);
});

test("with no findings repo the destination is the issues repo, only when it is private", () => {
  assert.equal(findingsDestination("/fake/alpha-app", repos("private")), "acme/x");
  assert.equal(findingsDestination("/fake/alpha-app", repos("public")), null);
  assert.equal(findingsDestination("/fake/alpha-app", repos(null)), null, "unreadable counts as public"); // prettier-ignore
  assert.equal(findingsDestination("/fake/alpha-app", { ...repos("private"), issuesRepo: () => null }), null); // prettier-ignore
});

test("a public destination files nothing: no title goes out, the card says why and only Close answers it", async () => {
  for (const seen of /** @type {const} */ (["public", null])) {
    const got = await filePackage(repos(seen));
    assert.deepEqual(got.titles, [], "a package name reaches no title");
    assert.deepEqual(got.filings, { filed: {}, taken: [] }, "no number saved");
    assert.equal(got.card?.status, "pending");
    assert.equal(got.card?.note, NO_FINDINGS_REPO);
    assert.equal(got.card?.weekly?.noFindingsRepo, true);
    const again = store.applyTaskOp({ op: "update", id: got.id, answer: "File 1 issue: package fake-pkg" }, NOW, OWNER); // prettier-ignore
    assert.match(again.error ?? "", /a private repo for findings is not set/);
    store.applyTaskOp({ op: "update", id: got.id, answer: "Close, file nothing" }, NOW, OWNER);
    assert.equal(store.readTasks().find((t) => t.id === got.id)?.status, "done");
  }
});

test("a card taken with no private repo for findings can only be closed (the server refuses a file answer)", async () => {
  await postCard({ project: scratch, card: CARD }, { destination: repos("public") });
  const card = cardOnBoard();
  assert.equal(card?.weekly?.noFindingsRepo, true);
  const id = card?.id ?? "";
  assert.match(store.applyTaskOp({ op: "update", id, answer: "File 1 issue: hole 1" }, NOW, OWNER).error ?? "", /a private repo for findings is not set/); // prettier-ignore
  assert.equal(cardOnBoard()?.status, "pending");
  store.applyTaskOp({ op: "update", id, answer: "Close, file nothing" }, NOW, OWNER);
  assert.equal(cardOnBoard()?.status, "done");
});

test("a retry after the findings repo changed files nothing: the saved number names the other repo's issue", async () => {
  const dir = testTempDir("xeno-weekly-filings-");
  await postCard({ project: scratch, card: CARD });
  const id = cardOnBoard()?.id ?? "";
  store.applyTaskOp({ op: "update", id, answer: "File 2 issues: hole 1, hole 3" }, NOW, OWNER);
  let calls = 0;
  const fileIssue = () => (calls++ === 0 ? Promise.resolve(42) : Promise.reject(new Error("fake gh down"))); // prettier-ignore
  await fileWeekly(id, () => {}, { dir, fileIssue, destination: repos("private", "acme/findings") }); // prettier-ignore
  assert.deepEqual(cardOnBoard()?.weekly?.filed, { "hole 1": 42 });
  assert.equal(cardOnBoard()?.status, "pending");
  // The setting is changed back to the project's own (private) issues repo, then the owner retries.
  store.applyTaskOp({ op: "update", id, answer: "File 1 issue: hole 3" }, NOW, OWNER);
  const before = calls;
  await fileWeekly(id, () => {}, { dir, fileIssue, destination: repos("private") });
  assert.equal(calls, before, "nothing is created");
  assert.equal(store.readTasks().find((t) => t.kind === "flow"), undefined, "no flow on this repo's #42"); // prettier-ignore
  assert.equal(cardOnBoard()?.status, "pending");
  assert.equal(cardOnBoard()?.note, OTHER_REPO_NOTE);
  // The card's record lost, the private filing alone still names the other repo.
  const t = /** @type {import("../../../lib/types.js").Task} */ (cardOnBoard());
  store.writeTasks(store.readTasks().map((x) => (x.id === id ? { ...t, weekly: { ...CARD, ticked: ["hole 1"] }, status: "in_progress" } : x))); // prettier-ignore
  await fileWeekly(id, () => {}, { dir, fileIssue, destination: repos("private") });
  assert.equal(cardOnBoard()?.note, OTHER_REPO_NOTE);
  assert.equal(
    store.readTasks().find((x) => x.kind === "flow"),
    undefined,
  );
});

test("a long package name is cut in the title to issuekit's limit; the body has the whole name", () => {
  const name = `@${"a".repeat(100)}/${"b".repeat(100)}`;
  const f = /** @type {const} */ ({ n: 1, kind: "package", name });
  const title = findingTitle("2026-12-28", f);
  assert.equal(titleError(title), null, "issuekit's own title check passes");
  assert.equal([...title].length, TITLE_MAX);
  assert.match(title, /^Old package @a+… of the weekly review of 2026-12-28$/);
  assert.ok(issueFields(PACKAGE_CARD, f).whatHappened.includes(`The package is ${name}.`));
  assert.equal(findingTitle("2026-12-28", { n: 1, kind: "package", name: "fake-pkg" }), "Old package fake-pkg of the weekly review of 2026-12-28"); // prettier-ignore
});

/** A fake gh for repoVisibility: its exit and output. @param {number | null} status @param {unknown} stdout */
const ghSays = (status, stdout) => () => ({ status, stdout });

test("the real visibility read: only 'true' is private; 'false', other output and a failed gh are not", () => {
  assert.equal(repoVisibility("acme/x", ghSays(0, "true\n")), "private");
  assert.equal(repoVisibility("acme/x", ghSays(0, "false\n")), "public");
  assert.equal(repoVisibility("acme/x", ghSays(0, "fake not a boolean")), null);
  assert.equal(repoVisibility("acme/x", ghSays(1, "true\n")), null);
  assert.equal(repoVisibility("acme/x", ghSays(null, null)), null);
});

test("the real visibility read decides the filing: a public answer files nothing, a private one files", async () => {
  for (const [out, filed] of /** @type {const} */ ([
    ["false\n", 0],
    ["fake", 0],
    ["true\n", 1],
  ])) {
    /** @type {string[]} */
    const titles = [];
    const fileIssue = (/** @type {string} */ title) => (titles.push(title), Promise.resolve(43));
    rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
    priv = testTempDir("xeno-weekly-private-");
    await postCard({ project: scratch, card: PACKAGE_CARD });
    const id = store.readTasks().find((t) => t.weekly?.id === PACKAGE_CARD.id)?.id ?? "";
    store.applyTaskOp({ op: "update", id, answer: "File 1 issue: package fake-pkg" }, NOW, OWNER);
    const destination = { ...repos("private"), visibility: (/** @type {string} */ r) => repoVisibility(r, ghSays(0, out)) }; // prettier-ignore
    await fileWeekly(id, () => {}, { dir: testTempDir("xeno-weekly-filings-"), fileIssue, destination }); // prettier-ignore
    assert.equal(titles.length, filed, `gh said ${JSON.stringify(out)}`);
  }
});

test("an agent cannot remove or rewrite the weekly card", async () => {
  await postCard({ project: scratch, card: CARD });
  const id = cardOnBoard()?.id ?? "";
  assert.match(store.applyTaskOp({ op: "remove", id }, NOW).error ?? "", /owner's weekly card/);
  assert.ok(cardOnBoard());
});
