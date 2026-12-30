// issuekit new in a project session (#331): the `changes` lines, and the owner's own words. A fake
// gh answers every call; no test reaches gh or the network. The owner's words are saved through the
// server's own writer (owner-requests.js) into a temp project folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testTempDir } from "../../lib/test-temp-dir.js";

const dir = testTempDir("issuekit-changes-");
process.env.GAME_DIR = dir;
process.env.XENOMOON_REGISTRY = `${dir}/no-registry.json`;
const { cmdNew } = await import("./issuekit-issue.js");
const owner = await import("../core/owner-requests.js");
const { readOwnerRequests } = owner;

/** @typedef {{ args: string[], input?: string }} Call */

/** `new` in a project session of chat `id`, with `changes` and `flags`; the refusal, the printed
 * lines and the gh calls. @param {unknown} changes @param {Record<string, string | boolean>} [flags]
 * @param {string} [id] */
function tryNew(changes, flags = {}, id = "chat-a") {
  /** @type {Call[]} */
  const calls = [];
  /** @type {string[]} */
  const lines = [];
  const fields = { whatHappened: "the tests are not named in the rules", changes };
  const env = { XENOMOON_PROJECT_SESSION: "1", XENOMOON_PROJECT_DIR: dir, CLAUDE_CODE_SESSION_ID: id }; // prettier-ignore
  try {
    cmdNew(
      [],
      { title: "Rules", "from-file": "-", repo: "acme/x", ...flags },
      {
        gh: (args, opts) => {
          calls.push({ args, input: opts?.input });
          if (args[0] === "search") return { status: 0, out: "[]", err: "" };
          return { status: 0, out: "https://github.com/acme/x/issues/9", err: "" };
        },
        cwd: dir,
        log: (l) => lines.push(l),
        readInput: () => JSON.stringify(fields),
        env,
        exit: () => {},
      },
    );
  } catch (e) {
    return { error: /** @type {Error} */ (e).message, lines, calls };
  }
  return { error: null, lines, calls };
}

const created = (/** @type {Call[]} */ calls) => calls.filter((c) => c.args[1] === "create");

test("refused: the reported issue (CLAUDE.md and library entries), 'project instructions', --force too; zero gh calls", () => {
  for (const changes of [
    ["CLAUDE.md — add the test command", "library entries — add the decision on the worktree"],
    ["project instructions — name the worktree rule"],
    [".gitignore — ignore the build folder", ".claude/library/decisions/x.md — new entry"],
  ]) {
    for (const flags of /** @type {Record<string, boolean>[]} */ ([{}, { force: true }])) {
      const r = tryNew(changes, flags);
      assert.match(r.error ?? "", /every changes line is CLAUDE\.md, \.gitignore or library entries/); // prettier-ignore
      assert.match(r.error ?? "", /waits on the board for the next real issue/);
      assert.match(r.error ?? "", /nextIssue/);
      assert.equal(r.calls.length, 0, JSON.stringify(changes));
    }
  }
});

test("refused: an unclear area, no changes, a line not in the form", () => {
  assert.match(tryNew(["docs — tidy up"]).error ?? "", /names an area, not a file/);
  assert.match(tryNew(undefined).error ?? "", /the fields need "changes"/);
  assert.match(tryNew(["update CLAUDE.md"]).error ?? "", /is not written as/);
});

test("opens: a real issue with a CLAUDE.md line, and README.md; the lines show on the issue", () => {
  const real = tryNew(["src/stats.js — fill the empty page", "CLAUDE.md — add the test command"]);
  assert.equal(real.error, null);
  const [create] = created(real.calls);
  assert.match(create?.input ?? "", /\*\*Changes:\*\*\n1\. src\/stats\.js — fill the empty page\n2\. CLAUDE\.md — add the test command/); // prettier-ignore
  assert.equal(tryNew(["README.md — say how to start"]).error, null);
});

test("outside a project session no changes are needed, as before", () => {
  /** @type {Call[]} */
  const calls = [];
  cmdNew(
    [],
    { title: "T", "from-file": "-", repo: "acme/x" },
    {
      gh: (args) => {
        calls.push({ args });
        return { status: 0, out: args[0] === "search" ? "[]" : "u", err: "" };
      },
      cwd: dir,
      log: () => {},
      readInput: () => JSON.stringify({ whatHappened: "x" }),
      env: {},
      exit: () => {},
    },
  );
  assert.equal(created(calls).length, 1);
});

/** The owner's typed turn in chat `id`, through the server's writer. @param {string} id @param {string} text */
const typed = (id, text) => {
  owner.noteOwnerText({ id }, text, "2026-12-30T10:00:00Z", dir);
};

const SETUP = ["CLAUDE.md — add the test command"];

test("--owner-said opens it when the owner typed those words in this chat to open an issue; the answer shows his whole message", () => {
  typed("chat-a", "Please open an issue for that, CLAUDE.md must say it");
  const r = tryNew(SETUP, { "owner-said": "open an issue for that" });
  assert.equal(r.error, null);
  assert.deepEqual(r.lines, [
    'The owner asked for it: "Please open an issue for that, CLAUDE.md must say it"',
    "created: https://github.com/acme/x/issues/9",
  ]);
  assert.equal(created(r.calls).length, 1);
});

test("--owner-said refuses words that do not ask, a card answer, and another chat's words", () => {
  typed("chat-b", "The orchestrator opened an issue to change CLAUDE.md");
  typed("chat-b", "you cannot create library without issue?");
  for (const words of [
    "The orchestrator opened an issue",
    "you cannot create library without issue?",
  ]) {
    const r = tryNew(SETUP, { "owner-said": words }, "chat-b");
    assert.match(r.error ?? "", /does not ask to open an issue/, words);
    assert.equal(r.calls.length, 0);
  }
  // A card answer is no typed turn: never kept, so never found.
  const card = tryNew(SETUP, { "owner-said": "Yes, open the issue" }, "chat-b");
  assert.match(card.error ?? "", /not words the owner typed in this chat/);
  typed("chat-c", "open an issue for the CLAUDE.md change");
  const other = tryNew(SETUP, { "owner-said": "open an issue for the CLAUDE.md change" }, "chat-b");
  assert.match(other.error ?? "", /not words the owner typed in this chat/);
  assert.equal(other.calls.length, 0);
});

test("--owner-said refuses his words when the message that holds them names none of these files", () => {
  typed("chat-f", "Please open an issue for the login outage");
  const r = tryNew(SETUP, { "owner-said": "open an issue" }, "chat-f");
  assert.match(r.error ?? "", /names none of the files of this issue's changes lines/);
  assert.equal(r.calls.length, 0);
  // "project instructions" and CLAUDE.md are one file.
  typed("chat-f", "open an issue for the project instructions");
  assert.equal(tryNew(SETUP, { "owner-said": "open an issue" }, "chat-f").error, null);
});

test("one chat keeps its newest KEEP_ASKS asks apart from its route requests", () => {
  /** @type {import("../core/owner-requests.js").RequestsHolder} */
  const ls = { id: "chat-d" };
  owner.noteOwnerText(ls, "the login is down, it's an outage", "2026-12-30T10:00:00Z", dir);
  for (let i = 0; i < 15; i++)
    owner.noteOwnerText(ls, `open an issue for CLAUDE.md change ${i}`, "2026-12-30T10:00:00Z", dir); // prettier-ignore
  const asks = owner.readOwnerAsks("chat-d", dir).map((r) => r.text);
  assert.equal(asks.length, 10);
  assert.equal(asks[0], "open an issue for CLAUDE.md change 5");
  assert.equal(asks.at(-1), "open an issue for CLAUDE.md change 14");
  assert.deepEqual(
    readOwnerRequests("chat-d", dir).map((r) => r.text),
    ["the login is down, it's an outage"],
  );
  const r = tryNew(SETUP, { "owner-said": "open an issue for CLAUDE.md change 14" }, "chat-d");
  assert.equal(r.error, null);
});

test("a resumed chat keeps its saved asks: the next ask is added to them", () => {
  /** @type {import("../core/owner-requests.js").RequestsHolder} */
  const first = { id: "chat-e" };
  owner.noteOwnerText(first, "open an issue for the CLAUDE.md rule", "2026-12-30T10:00:00Z", dir);
  // The resume builds the session from the saved file, as session.js does.
  const resumed = {
    id: "chat-e",
    ownerRequests: readOwnerRequests("chat-e", dir),
    ownerAsks: owner.readOwnerAsks("chat-e", dir),
  };
  owner.noteOwnerText(resumed, "open an issue for the .gitignore", "2026-12-30T10:01:00Z", dir);
  assert.deepEqual(
    owner.readOwnerAsks("chat-e", dir).map((r) => r.text),
    ["open an issue for the CLAUDE.md rule", "open an issue for the .gitignore"],
  );
});

test("a changes line with nothing after the dash is not real work: the setup-only issue stays refused", () => {
  const r = tryNew(["CLAUDE.md — add the test command", "src/app.js —   "]);
  assert.match(r.error ?? "", /"src\/app\.js — {3}" is not written as/);
  assert.equal(r.calls.length, 0);
});
