// The spend card end to end (#259 slice 1): ask kind spend with commands → the card (lists them,
// keeps the asking project's folder; buttons "Save these commands" and "None of them") → the
// owner's click → `policy.spendPatterns` and the answered mark in that project's settings. Typed
// words save nothing; after an answer the question is refused; a card whose project answers on
// another board saves nothing and stays open. GAME_DIR is a temp project set before the imports.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const root = realpathSync(testTempDir("xeno-spend-"));
mkdirSync(path.join(root, ".xenomoon"));
process.env.GAME_DIR = root;
const { makeAskTool } = await import("./ask-tool.js");
const store = await import("../features/tasks/tasks-store.js");

/** @typedef {import("../../lib/types.js").Task} Task */

const SETTINGS = path.join(root, ".xenomoon", "settings.json");
const POLICY = { push: "ask", spend: "ask", spendPatterns: [] };

beforeEach(() => {
  rmSync(path.join(root, ".xenomoon", "tasks.json"), { force: true });
  writeFileSync(SETTINGS, JSON.stringify({ onboarded: true, policy: POLICY }));
});

/** @typedef {{ onboarded?: boolean, policy: { push?: string, spendPatterns?: string[], spendPatternsAnswered?: string } }} Settings */
/** @returns {Settings} */
function settings() {
  const raw = /** @type {unknown} */ (JSON.parse(readFileSync(SETTINGS, "utf8")));
  return /** @type {Settings} */ (raw);
}

/** One spend ask. @param {Record<string, unknown>} extra
 * @returns {Promise<{ content: { text: string }[], isError?: boolean }>} */
async function ask(extra) {
  const t = makeAskTool(() => {}, /** @type {any} */ (() => {}));
  return /** @type {any} */ (await t.handler(/** @type {any} */ ({ kind: "spend", ...extra }), {})); // prettier-ignore
}

/** The open spend card. @returns {Task} */
const card = () =>
  /** @type {Task} */ (store.readTasks().find((t) => t.preset === "spend" && t.status !== "done")); // prettier-ignore

/** The owner's answer on a card. @param {Task} task @param {string} answer @param {boolean} [typed] */
const answer = (task, answer, typed = false) =>
  store.applyTaskOp({ op: "update", id: task.id, answer, ...(typed ? { typed } : {}) }, "2026-12-25T00:00:00.000Z", { by: "owner" }); // prettier-ignore

void test("the card lists the commands and keeps the asking project's folder; Save these commands saves them inside policy", async () => {
  const r = await ask({ commands: ["gen-assets", "eval:real"] });
  assert.notEqual(r.isError, true, r.content[0]?.text);
  const t = card();
  assert.equal(t.project, root);
  assert.deepEqual(t.commands, ["gen-assets", "eval:real"]);
  assert.deepEqual((t.options ?? []).map((o) => (typeof o === "string" ? o : o.label)), ["Save these commands", "None of them"]); // prettier-ignore
  assert.equal(answer(t, "Save these commands").error, undefined);
  const s = settings();
  assert.equal(s.onboarded, true);
  assert.equal(s.policy.push, "ask");
  assert.deepEqual(s.policy.spendPatterns, ["gen-assets", "eval:real"]);
  assert.equal(typeof s.policy.spendPatternsAnswered, "string");
});

void test("None of them saves the mark only, and the question is not asked again", async () => {
  await ask({ commands: ["gen-assets"] });
  answer(card(), "None of them");
  assert.deepEqual(settings().policy.spendPatterns, []);
  assert.equal(typeof settings().policy.spendPatternsAnswered, "string");
  const again = await ask({ commands: ["gen-assets"] });
  assert.equal(again.isError, true);
  assert.match(again.content[0]?.text ?? "", /already answered/);
});

void test("a second answer on an answered card (a stale page) is refused and saves nothing", async () => {
  await ask({ commands: ["gen-assets"] });
  const t = card();
  answer(t, "None of them");
  const before = settings();
  const r = answer(t, "Save these commands");
  assert.match(r.error ?? "", /already answered/);
  assert.deepEqual(settings(), before);
  assert.equal(store.readTasks().find((x) => x.id === t.id)?.answer, "None of them");
});

void test("a command with a line break is refused by the ask tool; nothing is filed", async () => {
  const r = await ask({ commands: ["gen-assets\nrm -rf"] });
  assert.equal(r.isError, true);
  assert.match(r.content[0]?.text ?? "", /control or invisible character/);
  assert.equal(store.readTasks().length, 0);
});

void test("typed words are Other: they save nothing and close the card (#288)", async () => {
  await ask({ commands: ["gen-assets"] });
  const t = card();
  answer(t, "only eval:real", true);
  assert.deepEqual(settings().policy, POLICY);
  const closed = store.readTasks().find((x) => x.id === t.id);
  assert.equal(closed?.other, "only eval:real");
  assert.equal(closed?.answer, undefined);
  answer(t, "Save these commands");
  assert.deepEqual(settings().policy, POLICY, "a later click on the closed card saves nothing");
});

void test("a command under 3 characters, an issue or a repo, or a list already saved is refused; nothing is filed", async () => {
  for (const extra of [
    { commands: ["ai"] },
    { commands: ["gen-assets"], issue: 4 },
    { commands: ["gen-assets"], repo: "acme-co/alpha-app" },
  ]) {
    // prettier-ignore
    const r = await ask(extra);
    assert.equal(r.isError, true);
  }
  writeFileSync(SETTINGS, JSON.stringify({ policy: { spendPatterns: ["eval:real"] } }));
  const set = await ask({ commands: ["gen-assets"] });
  assert.match(set.content[0]?.text ?? "", /already saved \(eval:real\)/);
  assert.equal(store.readTasks().length, 0);
});

void test("a card whose project answers on another board saves nothing and stays open", async () => {
  await ask({ commands: ["gen-assets"] });
  const other = realpathSync(testTempDir("xeno-spend-other-"));
  store.writeTasks(store.readTasks().map((t) => (t.preset === "spend" ? { ...t, project: other } : t))); // prettier-ignore
  const t = card();
  answer(t, "Save these commands");
  assert.deepEqual(settings().policy, POLICY);
  assert.equal(card()?.id, t.id);
});
