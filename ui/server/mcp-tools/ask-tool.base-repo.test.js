// The base repo card end to end (#236 slice 1): ask kind base-repo → the card (names a code repo,
// never the issue tracker repo; buttons: the addresses found and "No base repo") → the owner's
// click → `baseRepo` in .xenomoon/settings.json under that code repo. Typed words write nothing;
// "No base repo" is recorded and the card is not asked again; onboarding never asks it.
// GAME_DIR is a temp workspace with two children, alpha-app and alpha-site, set before the imports.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const root = realpathSync(testTempDir("xeno-base-repo-"));
const APP_UP = "https://github.com/acme-tmpl/alpha-app.git";
const APP_REMOTE = "git@github.com:acme-tmpl/alpha-app-mirror.git";
/** @param {string} name @param {string | null} upstream the git remote named upstream */
function child(name, upstream) {
  const dir = path.join(root, name);
  mkdirSync(dir);
  execFileSync("git", ["-C", dir, "init", "-q"]);
  if (upstream) execFileSync("git", ["-C", dir, "remote", "add", "upstream", upstream]);
}
child("alpha-app", APP_REMOTE);
child("alpha-site", "https://bot:secret@github.com/acme-tmpl/alpha-site.git"); // a password: never offered
mkdirSync(path.join(root, ".xenomoon"));
const repos = [
  { name: "alpha-app", path: "alpha-app", remote: "git@github.com:acme-co/alpha-app.git", upstream: APP_UP }, // prettier-ignore
  { name: "alpha-site", path: "alpha-site", remote: "https://github.com/acme-co/alpha-site.git" },
];
writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
process.env.GAME_DIR = root;
const { makeAskTool } = await import("./ask-tool.js");
const store = await import("../features/tasks/tasks-store.js");
const { SETUP_ORDER, isSetupPreset } = await import("../../lib/question-preset.js");

/** @typedef {import("../../lib/types.js").Task} Task */

const SETTINGS = path.join(root, ".xenomoon", "settings.json");
const GITHUB = { user: "acme-bot", commitEmail: "dev@example.invalid", issuesRepo: "acme-co/acme-issues" }; // prettier-ignore

beforeEach(() => {
  rmSync(path.join(root, ".xenomoon", "tasks.json"), { force: true });
  writeFileSync(SETTINGS, JSON.stringify({ github: GITHUB }));
});

/** @returns {Record<string, unknown>} */
function settings() {
  const raw = /** @type {unknown} */ (JSON.parse(readFileSync(SETTINGS, "utf8")));
  return /** @type {Record<string, unknown>} */ (raw);
}

/** One base-repo ask. @param {Record<string, unknown>} [extra]
 * @returns {Promise<{ content: { text: string }[], isError?: boolean }>} */
async function ask(extra = {}) {
  const t = makeAskTool(() => {}, /** @type {any} */ (() => {}));
  return /** @type {any} */ (await t.handler(/** @type {any} */ ({ kind: "base-repo", ...extra }), {})); // prettier-ignore
}

/** The open base-repo card. @returns {Task} */
const card = () =>
  /** @type {Task} */ (store.readTasks().find((t) => t.preset === "base-repo" && t.status !== "done")); // prettier-ignore

/** The owner's answer on a card. @param {Task} task @param {string} answer @param {boolean} [typed] */
const answer = (task, answer, typed = false) =>
  store.applyTaskOp({ op: "update", id: task.id, answer, ...(typed ? { typed } : {}) }, "2026-12-24T00:00:00.000Z", { by: "owner" }); // prettier-ignore

void test("the card names the code repo, never the issue tracker repo; its buttons are the addresses found and No base repo", async () => {
  const r = await ask({ repo: "acme-co/alpha-app" });
  assert.notEqual(r.isError, true, r.content[0]?.text);
  const t = card();
  assert.equal(t.title, "Which repo does acme-co/alpha-app get its updates from?");
  assert.doesNotMatch(JSON.stringify(t), /acme-issues/);
  assert.deepEqual(
    (t.options ?? []).map((o) => (typeof o === "string" ? o : o.label)),
    [APP_UP, APP_REMOTE, "No base repo"],
  );
  assert.equal(t.repo, "acme-co/alpha-app");
  assert.equal(t.issue, undefined);
  assert.equal(isSetupPreset(t.preset), true); // a chat card only, like a setup question
});

void test("the issue tracker repo, or no repo in a two-repo workspace, is refused; nothing is filed", async () => {
  for (const extra of [{ repo: "acme-co/acme-issues" }, {}]) {
    const r = await ask(extra);
    assert.equal(r.isError, true);
    assert.match(r.content[0]?.text ?? "", /acme-co\/alpha-app, acme-co\/alpha-site/);
  }
  assert.equal(store.readTasks().length, 0);
});

void test("a click on an address records it under the code repo; github.issuesRepo is untouched", async () => {
  await ask({ repo: "acme-co/alpha-app" });
  const res = answer(card(), APP_REMOTE);
  assert.equal(res.error, undefined);
  assert.deepEqual(settings().baseRepo, { "acme-co/alpha-app": APP_REMOTE });
  assert.deepEqual(settings().github, GITHUB);
});

void test("typed words, even an address, are Other: they write nothing and close the card (#288)", async () => {
  await ask({ repo: "acme-co/alpha-app" });
  const t = card();
  answer(t, APP_UP, true);
  assert.equal(settings().baseRepo, undefined);
  const closed = store.readTasks().find((x) => x.id === t.id);
  assert.equal(closed?.other, APP_UP);
  assert.equal(closed?.answer, undefined);
});

void test("No base repo is recorded as null and the card is not asked again; a password address is never offered", async () => {
  await ask({ repo: "acme-co/alpha-site" });
  const t = card();
  assert.deepEqual((t.options ?? []).map((o) => (typeof o === "string" ? o : o.label)), ["No base repo"]); // prettier-ignore
  answer(t, "No base repo");
  assert.deepEqual(settings().baseRepo, { "acme-co/alpha-site": null });
  const again = await ask({ repo: "acme-co/alpha-site" });
  assert.equal(again.isError, true);
  assert.match(
    again.content[0]?.text ?? "",
    /already recorded \(No base repo\); it is not asked again/,
  );
  assert.equal(store.readTasks().filter((x) => x.preset === "base-repo").length, 1);
});

void test("onboarding never asks it: base-repo is no step of the setup order", () => {
  assert.equal(/** @type {readonly string[]} */ (SETUP_ORDER).includes("base-repo"), false);
});
