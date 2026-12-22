// #151 follow-up: setup's main branch and the owner's correction (ask redo). GAME_DIR is one
// workspace parent whose single child repo's default branch is `develop` (origin/HEAD), with a
// local feature branch and `main` only on the remote: setup names and records `main`, never
// `develop`. `redo: true` asks an answered setup kind again; the next click replaces the answer.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-askredo-")));
const child = path.join(root, "app");
mkdirSync(child);
/** @param {string[]} args */
const git = (args) =>
  execFileSync("git", ["-C", child, "-c", "user.name=t", "-c", "user.email=t@t.invalid", ...args], {
    stdio: "ignore",
  });
git(["init", "-q", "-b", "develop"]);
git(["commit", "-q", "--allow-empty", "-m", "root"]);
git(["branch", "feature/x"]);
git(["update-ref", "refs/remotes/origin/develop", "HEAD"]);
git(["update-ref", "refs/remotes/origin/main", "HEAD"]); // main exists only on the remote
git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/develop"]);
mkdirSync(path.join(root, ".xenomoon"));
const repos = [{ name: "app", path: "app", remote: "git@github.com:acme/app.git" }];
writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
writeFileSync(path.join(root, ".issuekit.json"), JSON.stringify({ repo: "acme/app" }));
process.env.GAME_DIR = root;
const { makeAskTool } = await import("./ask-tool.js");
const { boardCardsOf } = await import("./chat-cards.fixture.js");
const store = await import("../features/tasks/tasks-store.js");
const ways = await import("../../lib/ways-of-working.js");

/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("../../lib/ways-of-working.js").SetupKind} SetupKind */

beforeEach(() => {
  for (const f of ["tasks.json", "settings.json"]) rmSync(path.join(root, ".xenomoon", f), { force: true }); // prettier-ignore
});

/** @param {unknown} r */
const textOf = (r) => /** @type {{ content: { text?: string }[] }} */ (r).content[0]?.text ?? "";
/** @param {unknown} r */
const isError = (r) => /** @type {{ isError?: boolean }} */ (r).isError === true;
/** The chat cards the sent messages place (#176: a "board" entry of a `tasks` message). */
const cardsOf = boardCardsOf;

/** A preset ask. @param {Record<string, unknown>} input */
async function ask(input) {
  /** @type {unknown[]} */
  const sent = [];
  const tool = makeAskTool((m) => void sent.push(m), /** @type {any} */ (() => {}));
  const r = await tool.handler(/** @type {any} */ ({ _by: undefined, ...input }), {});
  return { r, sent };
}

/** The newest question task of a kind. @param {string} kind @returns {Task} */
function question(kind) {
  const t = store
    .readTasks()
    .filter((x) => x.kind === "question" && x.preset === kind)
    .at(-1);
  assert.ok(t, `no ${kind} question`);
  return t;
}

/** Option labels of a task. @param {Task} t */
const labels = (t) => (t.options ?? []).map((o) => (typeof o === "string" ? o : o.label));

/** Click a label on the newest open task of a kind, the way the board does.
 * @param {string} kind @param {string} label */
function click(kind, label) {
  const t = question(kind);
  assert.ok(labels(t).includes(label), `${label} not in ${labels(t).join(" | ")}`);
  store.applyTaskOp({ op: "update", id: t.id, answer: label }, new Date().toISOString(), { by: "owner" }); // prettier-ignore
  return t.id;
}

/** Ask a kind (asserting it is built) and click the label of option `id` (or a stop label).
 * @param {SetupKind} kind @param {string} label @param {boolean} [redo] */
async function askClick(kind, label, redo) {
  const { r, sent } = await ask(redo ? { kind, redo } : { kind });
  assert.equal(isError(r), false, textOf(r));
  return { id: click(kind, label), sent };
}

/** @param {SetupKind} kind @param {string} id */
const lab = (kind, id) => ways.SETUP_QUESTIONS[kind].options.find((o) => o.id === id)?.label ?? "";

/** develop branch, worktrees, default stop "push", then go live "none": the block is written. */
async function fullSetup() {
  await askClick("develop", lab("develop", "develop"));
  await askClick("worktree", lab("worktree", "yes"));
  await askClick("default-stop", "push");
  await askClick("go-live", lab("go-live", "none"));
}

test("main (#151 fix): a develop default with main only on the remote names and records `main`", async () => {
  await askClick("develop", lab("develop", "develop"));
  await askClick("worktree", lab("worktree", "yes"));
  await ask({ kind: "default-stop" });
  const meanings = (question("default-stop").options ?? []).map((o) => (typeof o === "string" ? o : (o.meaning ?? ""))); // prettier-ignore
  assert.ok(
    meanings.some((m) => m.includes("`main`")),
    "a meaning names main",
  );
  assert.ok(
    meanings.every((m) => !m.includes("`develop` into `develop`")),
    meanings.join("\n"),
  );
  click("default-stop", "merged");
  await askClick("go-live", lab("go-live", "none"));
  const block = ways.readWaysOfWorking(root);
  assert.deepEqual(
    [block?.main, block?.develop, block?.way],
    ["main", "develop", "pr-into-develop"],
  );
});

test("main (#151 fix) pair: setupMain keeps the default branch when neither main nor master exists", () => {
  assert.equal(ways.setupMain(["develop", "main"], "develop"), "main");
  assert.equal(ways.setupMain(["develop", "master"], "develop"), "master");
  assert.equal(ways.setupMain(["develop", "trunk"], "trunk"), "trunk");
  assert.equal(ways.setupMain(["main"], null), null, "an unknown default stays unknown");
  assert.equal(ways.developDefault(["develop", "main"], "main"), "develop");
});

test("redo: default-stop after a click is asked again as a card; the new click replaces the answer", async () => {
  await askClick("develop", lab("develop", "develop"));
  await askClick("worktree", lab("worktree", "yes"));
  const first = (await askClick("default-stop", "push")).id;
  const plain = await ask({ kind: "default-stop" });
  assert.equal(isError(plain.r), true, "without redo an answered kind is refused");
  const { r, sent } = await ask({ kind: "default-stop", redo: true });
  assert.equal(isError(r), false, textOf(r));
  const again = question("default-stop");
  assert.notEqual(again.id, first);
  assert.deepEqual([again.status, again.answer], ["pending", undefined]);
  assert.deepEqual(
    cardsOf(sent).map((c) => c.taskId),
    [again.id],
  );
  click("default-stop", "commit");
  const old = store.readTasks().find((t) => t.id === first);
  assert.equal(old?.answer, undefined, "the old answer is gone");
  await askClick("go-live", lab("go-live", "none"));
  assert.equal(ways.readWaysOfWorking(root)?.defaultStop, "commit");
});

test("redo: after the block is written, a develop correction rewrites it and reopens default-stop", async () => {
  await fullSetup();
  assert.equal(ways.readWaysOfWorking(root)?.defaultStop, "push");
  const plain = await ask({ kind: "develop" });
  assert.match(textOf(plain.r), /already recorded.*pass redo: true/);
  await askClick("develop", lab("develop", "main-only"), true);
  assert.deepEqual(ways.readWaysOfWorking(root), { way: "pr-into-main", main: "main", goLive: "none" }); // prettier-ignore
  const stop = question("default-stop");
  assert.deepEqual([stop.status, stop.answer], ["pending", undefined]);
  assert.match(question("develop").note ?? "", /Reopened: .*ask kind "default-stop"/);
  const reask = await ask({ kind: "default-stop" });
  assert.equal(isError(reask.r), false, textOf(reask.r));
  assert.equal(question("default-stop").id, stop.id, "the reopened record is asked");
  assert.ok(
    labels(question("default-stop")).includes("merged"),
    "options rebuilt for the new route",
  );
  click("default-stop", "merged");
  assert.equal(ways.readWaysOfWorking(root)?.defaultStop, "merged");
});

test("redo pair: a worktree correction rewrites worktree only; default-stop stays answered", async () => {
  await fullSetup();
  await askClick("worktree", lab("worktree", "no"), true);
  const block = ways.readWaysOfWorking(root);
  assert.deepEqual(
    [block?.worktree, block?.defaultStop, block?.develop],
    [false, "push", "develop"],
  );
  assert.deepEqual([question("default-stop").status, question("default-stop").answer], ["done", "push"]); // prettier-ignore
});

test("redo: an unanswered kind, one decided by an earlier answer, and how-far are refused; nothing sent", async () => {
  const none = await ask({ kind: "develop", redo: true });
  assert.equal(isError(none.r), true);
  assert.match(textOf(none.r), /redo of "develop": it has no answer to correct/);
  assert.deepEqual(none.sent, []);
  await askClick("develop", lab("develop", "develop"));
  const decided = await ask({ kind: "branches", redo: true });
  assert.match(textOf(decided.r), /redo of "branches": it has no answer to correct/);
  const hf = await ask({ kind: "how-far", issue: 7, redo: true });
  assert.match(textOf(hf.r), /redo is for a setup kind only/);
  assert.equal(store.readTasks().length, 1);
});

test("redo pair: an answered kind is accepted with redo and asked as a card", async () => {
  await askClick("develop", lab("develop", "develop"));
  const { r, sent } = await ask({ kind: "develop", redo: true });
  assert.equal(isError(r), false, textOf(r));
  assert.equal(cardsOf(sent).length, 1);
});

test("redo (#151 one card): a correction while another setup card is open is refused, naming it", async () => {
  await askClick("develop", lab("develop", "develop"));
  await ask({ kind: "worktree" });
  const wt = question("worktree");
  const { r, sent } = await ask({ kind: "develop", redo: true });
  assert.equal(isError(r), true);
  assert.match(textOf(r), new RegExp(`one question at a time in the chat: ${wt.id} \\("worktree"\\)`)); // prettier-ignore
  assert.deepEqual(sent, []);
});
