// The repo a preset question carries (#140): the settings' `github.issuesRepo` wins over the code
// repo; a binding that exists but cannot be read is an error naming its file, never a question
// filed without a repo. GAME_DIR is one temp project set before the dynamic imports.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { asProjectServer, startedOn } from "../core/gh-identity-test-support.js";

after(asProjectServer(undefined)); // puts back this run's marker; each settings write below sets it (#140)

const scratch = mkdtempSync(path.join(tmpdir(), "xeno-ask-issues-"));
process.env.GAME_DIR = scratch;
const { makeAskTool } = await import("./ask-tool.js");
const store = await import("../features/tasks/tasks-store.js");

const SETTINGS = path.join(scratch, ".xenomoon", "settings.json");
const KIT = path.join(scratch, ".issuekit.json");
// Unparseable settings text: only the one holding the word "github" may carry a block, so only it stops.
const CUT_WITH_WORD = '{ "github": { "user": "acme-bot", ';
const CUT_NO_WORD = "{ not json";

beforeEach(() => {
  rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
  startedOn(SETTINGS); // the server as started on no file (#140)
  rmSync(KIT, { force: true });
  writeFileSync(KIT, JSON.stringify({ repo: "acme-co/acme-api" }));
});

/** @param {string} text */
function settings(text) {
  mkdirSync(path.dirname(SETTINGS), { recursive: true });
  writeFileSync(SETTINGS, text);
  startedOn(SETTINGS); // the server as started on it (#140)
}

/** @param {Record<string, unknown>} [extra] */
const block = (extra = {}) =>
  JSON.stringify({ github: { user: "acme-bot", commitEmail: "dev@example.invalid", ...extra } });

/** One preset call of `kind` (how-far carries its issue). @param {string} kind
 * @returns {Promise<{ content: { text: string }[], isError?: boolean }>} */
async function askKind(kind) {
  const t = makeAskTool(() => {}, /** @type {any} */ (() => {}));
  const input = kind === "how-far" ? { kind, issue: 7 } : { kind };
  return /** @type {any} */ (await t.handler(/** @type {any} */ (input), {}));
}
const askHowFar = () => askKind("how-far");
/** One preset kind of each path: how-far, the older way, and the first setup kind (go-live waits
 * its turn, ask-tool.setup.test.js). */
const KINDS = ["how-far", "way", "develop"];

const questions = () => store.readTasks().filter((t) => t.kind === "question");

void test("how-far carries the issues repo when the settings name one, not the code repo", async () => {
  settings(block({ issuesRepo: "acme-co/acme-issues" }));
  const r = await askHowFar();
  assert.notEqual(r.isError, true, r.content[0]?.text);
  assert.equal(questions().at(-1)?.repo, "acme-co/acme-issues");
});

void test("a broken github block is an error naming the settings file; nothing is filed", async () => {
  settings(JSON.stringify({ github: { user: "acme-bot" } }));
  const before = questions().length;
  const r = await askHowFar();
  assert.equal(r.isError, true);
  assert.match(r.content[0]?.text ?? "", /binding could not be read: .*settings\.json/);
  assert.equal(questions().length, before);
});

void test("a broken .issuekit.json is an error naming that file, not a question without a repo", async () => {
  writeFileSync(KIT, "{ not json");
  const before = questions().length;
  const r = await askHowFar();
  assert.equal(r.isError, true);
  assert.match(r.content[0]?.text ?? "", /\.issuekit\.json is not valid JSON/);
  assert.equal(questions().length, before);
});

void test("every preset kind carries the issues repo; a block without one carries the code repo", async () => {
  /** @type {[string, string][]} */
  const cases = [
    [block({ issuesRepo: "acme-co/acme-issues" }), "acme-co/acme-issues"],
    [block(), "acme-co/acme-api"],
  ];
  for (const [text, want] of cases) {
    for (const kind of KINDS) {
      settings(text);
      rmSync(path.join(scratch, ".xenomoon", "tasks.json"), { force: true });
      const r = await askKind(kind);
      assert.notEqual(r.isError, true, `${kind}: ${r.content[0]?.text}`);
      assert.equal(questions().at(-1)?.repo, want, kind);
    }
  }
});

void test("settings are read per call: the repo follows the block as it is added and removed", async () => {
  const seen = [];
  for (const text of [null, block({ issuesRepo: "acme-co/acme-issues" }), null]) {
    rmSync(path.join(scratch, ".xenomoon"), { recursive: true, force: true });
    startedOn(SETTINGS); // the server as started on no file (#140)
    if (text !== null) settings(text);
    await askHowFar();
    seen.push(questions().at(-1)?.repo);
  }
  assert.deepEqual(seen, ["acme-co/acme-api", "acme-co/acme-issues", "acme-co/acme-api"]);
});

/** The three bindings that exist but cannot be read, and the file the error must name. */
const BROKEN = [
  {
    name: "a github block without user",
    settings: JSON.stringify({ github: { commitEmail: "dev@example.invalid" } }),
    kit: null,
    file: /settings\.json/,
  },
  {
    name: "a settings file with invalid JSON",
    settings: CUT_WITH_WORD,
    kit: null,
    file: /settings\.json/,
  },
  {
    name: "an .issuekit.json with invalid JSON",
    settings: null,
    kit: "{ not json",
    file: /\.issuekit\.json is not valid JSON/,
  },
];

for (const b of BROKEN) {
  void test(`${b.name}: every preset kind is an error naming the file, and nothing is filed`, async () => {
    for (const kind of KINDS) {
      if (b.settings !== null) settings(b.settings);
      if (b.kit !== null) writeFileSync(KIT, b.kit);
      const r = await askKind(kind);
      assert.equal(r.isError, true, kind);
      assert.match(
        r.content[0]?.text ?? "",
        /^ask refused: the project's GitHub binding could not be read: /,
        kind,
      );
      assert.match(r.content[0]?.text ?? "", b.file, kind);
      assert.equal(questions().length, 0, kind);
    }
  });
}

void test("a settings file with invalid JSON and no word github reads as no block: every preset kind is filed with the code repo", async () => {
  for (const kind of KINDS) {
    settings(CUT_NO_WORD);
    rmSync(path.join(scratch, ".xenomoon", "tasks.json"), { force: true });
    const r = await askKind(kind);
    assert.notEqual(r.isError, true, `${kind}: ${r.content[0]?.text}`);
    assert.equal(questions().at(-1)?.repo, "acme-co/acme-api", kind);
  }
});

void test("no repo known at all keeps today's results: how-far asks for the repo, way is filed without one (go-live waits its turn: ask-tool.setup.test.js)", async () => {
  rmSync(KIT, { force: true });
  const far = await askHowFar();
  assert.equal(far.isError, true);
  assert.match(
    far.content[0]?.text ?? "",
    /this project names no single repo, pass repo: "owner\/name"/,
  );
  assert.equal(questions().length, 0);
  for (const kind of ["way"]) {
    const r = await askKind(kind);
    assert.notEqual(r.isError, true, `${kind}: ${r.content[0]?.text}`);
    assert.equal(questions().at(-1)?.preset, kind);
    assert.equal(questions().at(-1)?.repo, undefined, kind);
  }
});
