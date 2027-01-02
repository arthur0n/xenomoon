// The ask tool's project setup kinds (#151): develop, branches, worktree, default-stop are built
// by the tool, one at a time from the board's answers, and refused once settled; how-far puts the
// project's default stop first. GAME_DIR is one temp project set before the dynamic imports.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const scratch = testTempDir("xeno-asksetup-");
process.env.GAME_DIR = scratch;
const { installFeatures } = await import("../start/install-features.js");
installFeatures();
const { makeAskTool } = await import("./ask-tool.js");
const { boardCardsOf } = await import("./chat-cards.fixture.js");
const store = await import("../features/tasks/tasks-store.js");
const ways = await import("../../lib/ways-of-working.js");
const { ASK_BUILTIN_REFUSED, makeCanUseTool, makeCallerQueue } =
  await import("../core/session-permissions.js");
const { refuseQuestion } = await import("./question-gate.js");
const { FLOW_VERSION } = await import("../features/tasks/flow-task.js");
const { MAX_MEANING } = await import("../../lib/question-preset.js");
const { assertTradeOffs } = await import("../features/tasks/question-test-support.js");

/** @typedef {import("../../lib/types.js").Task} Task */

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  writeFileSync(path.join(scratch, ".issuekit.json"), JSON.stringify({ repo: "acme/app" }));
});

/** @param {unknown} r */
const textOf = (r) => /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
/** @param {unknown} r */
const isError = (r) => /** @type {{ isError?: boolean }} */ (r).isError === true;

/** A preset ask with only kind (and issue). @param {Record<string, unknown>} input */
async function ask(input) {
  /** @type {unknown[]} */
  const sent = [];
  const tool = makeAskTool((m) => void sent.push(m), /** @type {any} */ (() => {}));
  const r = await tool.handler(/** @type {any} */ ({ _by: undefined, ...input }), {});
  return { r, sent };
}

/** The newest question task of a preset. @param {string} preset @returns {Task} */
function question(preset) {
  const t = store
    .readTasks()
    .filter((x) => x.kind === "question" && x.preset === preset)
    .at(-1);
  assert.ok(t, `no ${preset} question`);
  return t;
}

/** Ask a setup kind and answer it with the label of option `id` the way the board does.
 * @param {import("../../lib/ways-of-working.js").SetupKind} kind @param {string} id */
async function askAndAnswer(kind, id) {
  const { r } = await ask({ kind });
  assert.equal(isError(r), false, textOf(r));
  const t = question(kind);
  const answer = ways.SETUP_QUESTIONS[kind].options.find((o) => o.id === id)?.label;
  store.applyTaskOp({ op: "update", id: t.id, answer }, new Date().toISOString(), { by: "owner" });
}

test("setup kinds (#151): built by the tool one at a time; no feature branches skips worktree and offers push-to-main stops only", async () => {
  const first = await ask({ kind: "develop" });
  assert.equal(isError(first.r), false, textOf(first.r));
  const dev = question("develop");
  assert.equal(dev.title, ways.SETUP_QUESTIONS.develop.question);
  assert.deepEqual(
    (dev.options ?? []).map((o) => (typeof o === "string" ? o : o.label)),
    ["Main only", "Main plus a develop branch"],
  );
  assert.deepEqual([dev.preset, dev.repo, dev.issue], ["develop", "acme/app", undefined]);
  assert.deepEqual(
    first.sent.map((m) => /** @type {{ type: string }} */ (m).type),
    ["tasks"],
  );
  assert.deepEqual(cards(first.sent).map((c) => c.taskId), [dev.id]); // prettier-ignore
  assert.match(textOf(first.r), new RegExp(`shown in the chat as a card \\(record ${dev.id} `));
  store.applyTaskOp({ op: "update", id: dev.id, answer: "Main only" }, new Date().toISOString(), {
    by: "owner",
  });
  await askAndAnswer("branches", "no");
  const wt = await ask({ kind: "worktree" });
  assert.equal(isError(wt.r), true);
  assert.match(textOf(wt.r), /not the next one.*Ask kind "default-stop" next/);
  assert.deepEqual(wt.sent, []);
  const stop = await ask({ kind: "default-stop" });
  assert.equal(isError(stop.r), false, textOf(stop.r));
  assert.deepEqual(
    (question("default-stop").options ?? []).map((o) => (typeof o === "string" ? o : o.label)),
    ["no commit", "commit", "push"],
  );
});

test("setup kinds (#151): an answered kind or one whose turn has not come is refused; built once it is next", async () => {
  const early = await ask({ kind: "default-stop" });
  assert.equal(isError(early.r), true);
  assert.match(textOf(early.r), /Ask kind "develop" next/);
  await askAndAnswer("develop", "develop");
  const again = await ask({ kind: "develop" });
  assert.equal(isError(again.r), true);
  assert.match(textOf(again.r), /Ask kind "worktree" next/);
  const branches = await ask({ kind: "branches" });
  assert.equal(isError(branches.r), true, "a develop branch decides feature branches");
  await askAndAnswer("worktree", "yes");
  const stop = await ask({ kind: "default-stop" });
  assert.equal(isError(stop.r), false, textOf(stop.r));
  assert.equal((question("default-stop").options ?? []).length, 7);
  assert.equal(store.readTasks().filter((t) => t.preset === "develop").length, 1);
});

test("setup kinds (#151): refused once the block is recorded, naming it; default-stop too once it has a default", async () => {
  const block = { way: "pr-into-main", main: "main", goLive: "ci", defaultStop: "merged" };
  assert.ok(ways.writeWaysOfWorking(scratch, block));
  for (const kind of ["develop", "branches", "worktree", "default-stop"]) {
    const { r, sent } = await ask({ kind });
    assert.equal(isError(r), true, kind);
    assert.match(textOf(r), /already recorded: pr-into-main, main `main`, go live ci/);
    assert.deepEqual(sent, []);
  }
});

// #278: a recorded block with no default stop is asked default-stop once, from its own route.
test("default-stop on a recorded block with no default: asked, its choices the recorded route, go live when CI deploys", async () => {
  assert.ok(ways.writeWaysOfWorking(scratch, { way: "pr-into-main", main: "main", goLive: "ci" }));
  const { r } = await ask({ kind: "default-stop" });
  assert.equal(isError(r), false, textOf(r));
  assert.deepEqual(
    (question("default-stop").options ?? []).map((o) => (typeof o === "string" ? o : o.label)),
    ["no commit", "commit", "push", "pull request opened", "merged", "go live"],
  );
  // The other setup kinds stay refused.
  assert.equal(isError((await ask({ kind: "develop" })).r), true);
});

test("how-far (#151): the recorded default stop is offered first and marked; without one, route order", async () => {
  // goLive none: no go live point (#201 adds it only under ci).
  const block = { way: "pr-into-main", main: "main", goLive: "none", defaultStop: "merged" };
  assert.ok(ways.writeWaysOfWorking(scratch, block));
  await ask({ kind: "how-far", issue: 7 });
  const opts = /** @type {{ label: string, meaning: string }[]} */ (question("how-far").options);
  assert.deepEqual(
    opts.map((o) => o.label),
    ["merged", "no commit", "commit", "push", "pull request opened"],
  );
  assert.match(
    opts[0]?.meaning ?? "",
    /^Merged into `main`\. This is the project's default stop\.$/,
  );
  assert.equal(opts.filter((o) => /default stop/.test(o.meaning)).length, 1);
  assert.ok(opts.every((o) => o.label !== "go live"));
});

test("setup kinds (#151): an own-answer develop name builds default-stop meanings that name it", async () => {
  await ask({ kind: "develop" });
  const dev = question("develop");
  const confirm = ways.developConfirmOption("staging", "main")?.label;
  assert.ok(confirm);
  // #151 C5, #288: typed words are Other; the confirm option is a click only on the question asked again.
  store.applyTaskOp({ op: "update", id: dev.id, answer: "staging", typed: true }, new Date().toISOString(), { by: "owner" }); // prettier-ignore
  assert.equal(isError((await ask({ kind: "develop", suggest: "develop:staging" })).r), false);
  store.applyTaskOp({ op: "update", id: question("develop").id, answer: confirm }, new Date().toISOString(), { by: "owner" }); // prettier-ignore
  assert.equal(
    isError((await ask({ kind: "branches" })).r),
    true,
    "a develop branch decides branches",
  );
  await askAndAnswer("worktree", "no");
  const stop = await ask({ kind: "default-stop" });
  assert.equal(isError(stop.r), false, textOf(stop.r));
  const opts = /** @type {{ id?: string, label: string, meaning: string }[]} */ (
    question("default-stop").options
  );
  assert.equal(opts.length, 7);
  assert.ok(
    opts.some((o) => o.meaning.includes("`staging`")),
    "a meaning names staging",
  );
  assert.ok(
    opts.every((o) => !o.meaning.includes("`develop`")),
    "none names the default develop",
  );
});

/** The chat cards an ask placed, each with what its task shows (#176: a "board" entry of a `tasks` message). */
const cards = boardCardsOf;

/** Own words "staging" on the develop question: Other closes it (#288); its task. */
async function developWithWords() {
  await ask({ kind: "develop" });
  const dev = question("develop");
  store.applyTaskOp({ op: "update", id: dev.id, answer: "staging" }, new Date().toISOString(), {
    by: "owner",
  });
  return dev;
}

test("suggest (#151 row 10, #288): the matched option goes first and says so, on a new question after Other", async () => {
  const dev = await developWithWords();
  const { r, sent } = await ask({ kind: "develop", suggest: "develop:staging" });
  assert.equal(isError(r), false, textOf(r));
  const t = question("develop");
  assert.notEqual(t.id, dev.id, "Other closed the first: a new record");
  assert.equal(t.status, "pending");
  assert.equal(store.readTasks().filter((x) => x.preset === "develop").length, 2);
  const opts = /** @type {{ label: string, meaning: string }[]} */ (t.options);
  assert.equal(opts[0]?.label, ways.developConfirmOption("staging", "main")?.label);
  assertTradeOffs(t.options, "the branch the owner named"); // #350
  assert.equal(opts[0]?.meaning, `${ways.developConfirmOption("staging", "main")?.meaning} Matched from the owner's words "staging".`); // prettier-ignore
  assert.equal(opts.length, 3);
  const [card] = cards(sent);
  assert.deepEqual([card?.taskId, card?.preset, card?.options], [t.id, "develop", opts]);
});

// #151 C5/C8, #288: the words are read from the Other answer; a task written before, from its note.
test("suggest (#151 C5): words typed with typed:true are read from `other`; a legacy note still reads", async () => {
  await ask({ kind: "develop" });
  const dev = question("develop");
  const now = new Date().toISOString();
  store.applyTaskOp({ op: "update", id: dev.id, answer: "staging", typed: true }, now, { by: "owner" }); // prettier-ignore
  assert.equal(question("develop").other, "staging");
  assert.doesNotMatch(question("develop").note ?? "", /Owner's words/);
  const typed = await ask({ kind: "develop", suggest: "develop:staging" });
  assert.equal(isError(typed.r), false, textOf(typed.r));
  const opts = /** @type {{ label: string, meaning: string }[]} */ (question("develop").options);
  assert.match(opts[0]?.meaning ?? "", / Matched from the owner's words "staging"\.$/);
  // A task written before own words had a field: the words sit JSON-quoted on its note.
  const legacy = { ...question("develop"), ownWords: undefined, note: 'Owner\'s words: "staging". Not recorded.' }; // prettier-ignore
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([legacy]));
  const old = await ask({ kind: "develop", suggest: "develop:staging" });
  assert.equal(isError(old.r), false, textOf(old.r));
});

// #230: the option's meaning comes first, so long owner words are cut by the meaning clamp, never it.
test("suggest (#230): a suggested option keeps its whole meaning under long owner words", async () => {
  const name = `release/${"a".repeat(140)}`;
  await ask({ kind: "develop" });
  const dev = question("develop");
  store.applyTaskOp({ op: "update", id: dev.id, answer: name, typed: true }, new Date().toISOString(), { by: "owner" }); // prettier-ignore
  const { r } = await ask({ kind: "develop", suggest: `develop:${name}` });
  assert.equal(isError(r), false, textOf(r));
  const want = ways.developConfirmOption(name, "main")?.meaning ?? "";
  assert.ok(want.includes(name));
  const opts = /** @type {{ label: string, meaning: string }[]} */ (question("develop").options);
  assert.ok(opts[0]?.meaning.startsWith(want), opts[0]?.meaning);
});

// #230 review: a branch name so long that the meaning alone would pass the limit is quoted
// shortened; the sentence stays whole and the "Matched from" part is what is cut.
test("suggest (#230): a very long branch name keeps the meaning whole and inside the limit", async () => {
  const name = `release/${"a".repeat(240)}`;
  await ask({ kind: "develop" });
  const dev = question("develop");
  store.applyTaskOp({ op: "update", id: dev.id, answer: name, typed: true }, new Date().toISOString(), { by: "owner" }); // prettier-ignore
  const { r } = await ask({ kind: "develop", suggest: `develop:${name}` });
  assert.equal(isError(r), false, textOf(r));
  const want = ways.developConfirmOption(name, "main")?.meaning ?? "";
  assert.ok(want.length <= MAX_MEANING, `${want.length}`);
  assert.match(
    want,
    /first; it is merged into main later\. .* type its name as your own answer\.$/,
  );
  const opts = /** @type {{ label: string, meaning: string }[]} */ (question("develop").options);
  assert.ok(opts[0]?.meaning.startsWith(want), opts[0]?.meaning);
  assert.ok((opts[0]?.meaning.length ?? 0) <= MAX_MEANING);
});

test("suggest (#151 row 10): an id the question lacks, or suggest on how-far, is refused; nothing filed", async () => {
  await ask({ kind: "develop" });
  const before = store.readTasks().length;
  const bad = await ask({ kind: "develop", suggest: "develop:staging" });
  assert.equal(isError(bad.r), true, "no kept words, no confirm option");
  assert.match(
    textOf(bad.r),
    /suggest "develop:staging" is no option.*valid ids: "main-only", "develop"\.$/,
  );
  assert.deepEqual(bad.sent, []);
  const hf = await ask({ kind: "how-far", issue: 7, suggest: "push" });
  assert.equal(isError(hf.r), true);
  assert.match(textOf(hf.r), /suggest is for a setup kind only/);
  assert.equal(store.readTasks().length, before);
});

/** Put `n` open flow tasks (and one done) on the board, after the tasks `keep`.
 * @param {number} n @param {Task[]} [keep] */
function flows(n, keep = []) {
  const now = new Date().toISOString();
  /** @type {(i: number, status: string) => object} */
  const flow = (i, status) => ({ id: `f${i}`, title: `#${i}`, owner: "agent", status, kind: "flow", created: now }); // prettier-ignore
  const list = [
    ...keep,
    ...Array.from({ length: n }, (_, i) => flow(i + 1, "in_progress")),
    flow(99, "done"),
  ];
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify(list));
}

test("placement (#151 row 10): how-far is a chat card with at most one flow in progress, on the board with two", async () => {
  flows(1);
  const one = await ask({ kind: "how-far", issue: 7 });
  assert.equal(isError(one.r), false, textOf(one.r));
  const [card] = cards(one.sent);
  assert.deepEqual([card?.taskId, card?.issue], [question("how-far").id, 7]);
  assert.match(textOf(one.r), /shown in the chat/);
  assert.match(textOf(one.r), /write no message after this card in this turn/i, "#287");
  flows(2);
  const two = await ask({ kind: "how-far", issue: 8 });
  assert.equal(isError(two.r), false, textOf(two.r));
  assert.deepEqual(cards(two.sent), []);
  assert.equal(two.sent.length, 1, "the board broadcast only");
  assert.match(textOf(two.r), /filed to the board/);
  assert.match(textOf(two.r), /write no message after this card in this turn/i, "#287");
});

test("one-channel guard (#151 row 10): a free inline copy of the chat-card question is denied; another built-in question is refused (#112)", async () => {
  await ask({ kind: "develop" });
  /** @type {string[]} */
  const waited = [];
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "ask", autonomousActive: false }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (async (/** @type {string} */ k) => (waited.push(k), {})),
    log: () => undefined,
    agentByTool: new Map(),
    callers: makeCallerQueue(),
  });
  const opts = { toolUseID: "tu1", requestId: "r1", signal: new AbortController().signal };
  const q = (/** @type {string} */ text) => ({ questions: [{ question: text }] });
  const dup = await canUse("AskUserQuestion", q(question("develop").title), opts);
  assert.ok(dup);
  assert.equal(dup.behavior, "deny");
  assert.match(/** @type {{ message: string }} */ (dup).message, /as a card in the chat/);
  assert.deepEqual(waited, []);
  const other = await canUse("AskUserQuestion", q("Ship the docs today?"), opts);
  assert.deepEqual(other, { behavior: "deny", message: ASK_BUILTIN_REFUSED });
  assert.deepEqual(waited, []);
});

test("one card (#151): another chat kind is refused while a card is open, naming it; the same kind shows its record again", async () => {
  await ask({ kind: "develop" });
  const dev = question("develop");
  const hf = await ask({ kind: "how-far", issue: 7 });
  assert.equal(isError(hf.r), true);
  assert.equal(
    textOf(hf.r),
    `ask refused: one question at a time in the chat: ${dev.id} ("develop") is still open. Wait for its answer; it arrives as a turn.`,
  );
  assert.deepEqual(hf.sent, []);
  const again = await ask({ kind: "develop" });
  assert.equal(isError(again.r), false, textOf(again.r));
  assert.deepEqual(cards(again.sent).map((c) => c.taskId), [dev.id]); // prettier-ignore
  assert.equal(store.readTasks().filter((t) => t.kind === "question").length, 1);
});

test("one card (#151): a how-far in the chat blocks a setup kind; a board-only how-far neither blocks nor is blocked", async () => {
  flows(1);
  await ask({ kind: "how-far", issue: 7 });
  const blocked = await ask({ kind: "develop" });
  assert.match(textOf(blocked.r), /one question at a time in the chat: \S+ \("how-far"\)/);
  flows(2);
  await ask({ kind: "how-far", issue: 8 });
  const dev = await ask({ kind: "develop" });
  assert.equal(isError(dev.r), false, textOf(dev.r));
  const board = await ask({ kind: "how-far", issue: 9 });
  assert.equal(isError(board.r), false, textOf(board.r));
  assert.match(textOf(board.r), /filed to the board/);
});

test("go-live keeps its turn (#151): refused before the other setup kinds are settled", async () => {
  const { r, sent } = await ask({ kind: "go-live" });
  assert.equal(isError(r), true);
  assert.match(textOf(r), /setup question "go-live" is not the next one.*Ask kind "develop" next/);
  assert.deepEqual(sent, []);
});

/** One open flow task of #84 mid-work (at build, not an owner stop). */
function midWork() {
  const now = new Date().toISOString();
  const flow = { issue: "84", at: "build", triage: 0, fix: 0, placed: "build", v: FLOW_VERSION };
  const t = { id: "f1", title: "#84 · build", owner: "agent", status: "in_progress", kind: "flow", created: now, flow }; // prettier-ignore
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "tasks.json"), JSON.stringify([t]));
}

test("setup preset (#112): asked with no issue while one issue is mid-work, it passes the gate and shows", async () => {
  midWork();
  const { r, sent } = await ask({ kind: "develop" });
  assert.equal(isError(r), false, textOf(r));
  assert.deepEqual(cards(sent).map((c) => c.taskId), [question("develop").id]); // prettier-ignore
});

test("refuseQuestion (#112): passes the preset to the gate; the same question without it counts as the mid-work issue", async () => {
  midWork();
  /** @type {unknown[]} */
  const logged = [];
  const q = { issue: undefined, toolName: /** @type {const} */ ("mcp__ui__ask"), agent: "a", question: "Develop?" }; // prettier-ignore
  /** @type {import("../core/connection.js").LiveSession["log"]} */
  const log = (...a) => void logged.push(a);
  assert.equal(await refuseQuestion({ ...q, log, preset: "develop" }), undefined);
  assert.deepEqual(logged, []);
  const r = await refuseQuestion({ ...q, log });
  assert.equal(r?.isError, true);
  assert.match(textOf(r), /counts as #84/);
  assert.equal(logged.length, 1);
});
