// node:test coverage for the epic tool's issues repo (#140): settings `github.issuesRepo` selects
// the GitHub store even with no origin, and every gh call then carries -R; without it the argv is
// today's, byte for byte; a binding that cannot be read stops the op. gh and git are the fake of
// epic-tool-test-support.js passed through makeEpicTool({ exec }): no test runs the real gh.
import { test, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { callTool, ghCalls, makeFakeRunner } from "./epic-tool-test-support.js";
import { asProjectServer, startedOn } from "../core/gh-identity-test-support.js";

after(asProjectServer(undefined)); // puts back this run's marker; each settings write below sets it (#140)

const PROJECT = realpathSync(mkdtempSync(path.join(tmpdir(), "xeno-epic-repo-")));
process.env.GAME_DIR = PROJECT;
const { makeEpicTool } = await import("./epic-tool.js");

const SETTINGS = path.join(PROJECT, ".xenomoon", "settings.json");
const WORKSPACE = path.join(PROJECT, ".xenomoon", "workspace.json");
const ISSUES = "acme-co/acme-issues";
// Unparseable settings text: only the one holding the word "github" may carry a block, so only it stops.
const CUT_WITH_WORD = '{ "github": { "user": "octo-cat", ';
const CUT_NO_WORD = "{ not json";
const EPIC = { title: "Epic: big", body: "## Goal\n\nship it\n", labels: [{ name: "epic" }] };

const fake = makeFakeRunner();
const t = makeEpicTool({ exec: fake.exec });
/** @param {object} input */
const call = (input) => callTool(t, input);
const ghArgv = () => ghCalls(fake.calls).map((c) => c.args);

/** @param {Record<string, unknown> | string} github the `github` block, or raw file text */
function settings(github) {
  mkdirSync(path.dirname(SETTINGS), { recursive: true });
  const text =
    typeof github === "string"
      ? github
      : JSON.stringify({
          github: { user: "octo-cat", commitEmail: "dev@example.invalid", ...github },
        });
  writeFileSync(SETTINGS, text);
  startedOn(SETTINGS); // the server as started on it (#140)
}

/** One chart, one list, one fog edit: the ops' argv, in order. */
async function runOps() {
  fake.calls = [];
  const charted = await call({ op: "chart", title: "Big", goal: "ship" });
  await call({ op: "list" });
  await call({ op: "fog", ref: "8", question: "dim" });
  return { charted, argv: ghArgv() };
}

/** @param {string[]} r */
const today = (r) => [
  ["label", "create", "epic", "--color", "B08D57", "--description", "Xenomoon epic", ...r],
  [
    "issue",
    "create",
    "--title",
    "Epic: Big",
    "--label",
    "epic",
    "--body-file",
    "-",
    "--assignee",
    "@me",
    ...r,
  ],
  ["issue", "list", "--label", "epic", "--state", "open", ...r],
  ["issue", "view", "8", "--json", "title,body,labels", ...r],
  ["issue", "edit", "8", "--body-file", "-", ...r],
];

beforeEach(() => {
  fake.origin = false;
  fake.issues = { 8: EPIC };
  fake.calls = [];
  rmSync(path.join(PROJECT, ".xenomoon"), { recursive: true, force: true });
  startedOn(SETTINGS); // the server as started on no file (#140)
  rmSync(path.join(PROJECT, "design"), { recursive: true, force: true });
  rmSync(path.join(PROJECT, ".issuekit.json"), { force: true });
});

test("an issuesRepo selects the GitHub store with no origin and no git repo, and every gh call carries -R", async () => {
  settings({ issuesRepo: ISSUES });
  writeFileSync(path.join(PROJECT, ".issuekit.json"), JSON.stringify({ repo: "acme-co/acme-api" }));
  const { charted, argv } = await runOps();
  assert.match(charted, /epic charted \(github\)/);
  assert.deepEqual(argv, today(["-R", ISSUES]));
  assert.equal(existsSync(path.join(PROJECT, "design")), false, "nothing in the local store");
});

test("no issuesRepo, with an origin: the argv is today's, byte for byte, with no -R", async () => {
  fake.origin = true;
  settings({});
  const { charted, argv } = await runOps();
  assert.match(charted, /epic charted \(github\)/);
  assert.deepEqual(argv, today([]));
});

test("no settings and no origin: the local store, no gh call", async () => {
  const out = await call({ op: "chart", title: "Loc", goal: "ship" });
  assert.match(out, /epic charted \(local\): design\/epics\/loc\.md/);
  assert.deepEqual(ghArgv(), []);
});

test("a workspace parent: the issuesRepo picks GitHub with no LOCAL note; without it, today's note", async () => {
  mkdirSync(path.join(PROJECT, "acme-api"), { recursive: true });
  settings({ issuesRepo: ISSUES });
  const manifest = {
    name: "acme-api",
    path: "acme-api",
    remote: "git@github.com:acme-co/acme-api.git",
  };
  writeFileSync(WORKSPACE, JSON.stringify({ version: 1, repos: [manifest] }));
  const bound = await call({ op: "list" });
  assert.doesNotMatch(bound, /LOCAL store/);
  assert.deepEqual(ghArgv(), [
    ["issue", "list", "--label", "epic", "--state", "open", "-R", ISSUES],
  ]);
  settings({});
  fake.calls = [];
  const unbound = await call({ op: "list" });
  assert.match(
    unbound,
    /^no open epics\n⚠ workspace parent \(1 repos, no origin\): epics use the LOCAL store/,
  );
  assert.deepEqual(ghArgv(), []);
});

test("a broken github block or an unreadable settings file fails the op naming the file; no store is used", async () => {
  const broken = [
    () => {
      settings({ issuesRepo: "not a repo" });
    },
    () => {
      settings(CUT_WITH_WORD);
    },
    () => {
      mkdirSync(SETTINGS, { recursive: true });
    },
  ];
  /** @type {Array<Record<string, string>>} */
  const inputs = [
    { op: "chart", title: "Big", goal: "g" },
    { op: "list" },
    { op: "fog", ref: "8", question: "q" },
  ];
  for (const make of broken) {
    rmSync(path.join(PROJECT, ".xenomoon"), { recursive: true, force: true });
    make();
    for (const input of inputs) {
      fake.calls = [];
      const out = await call(input);
      assert.ok(out.startsWith(`epic tool error: ${SETTINGS}: `), out);
      assert.deepEqual(fake.calls, [], "no gh and no git call");
      assert.equal(existsSync(path.join(PROJECT, "design")), false, "nothing in the local store");
    }
  }
});

test("an unparseable settings file without the word github is no block: the local store, or today's argv with an origin", async () => {
  rmSync(path.join(PROJECT, ".xenomoon"), { recursive: true, force: true });
  settings(CUT_NO_WORD);
  fake.calls = [];
  const local = await call({ op: "chart", title: "Nb", goal: "ship" });
  assert.match(local, /epic charted \(local\)/);
  assert.deepEqual(ghArgv(), [], "no gh call");
  fake.origin = true;
  fake.calls = [];
  await call({ op: "list" });
  assert.deepEqual(ghArgv(), [today([])[2]], "with an origin: gh without -R");
});

/** Every op that calls gh, with the gh argv it makes on an epic (#8): the argv of the existing
 * tests (view labels, edit by body file, label/issue create, list), taken from `today`. */
const OP_ARGV = /** @type {Array<[Record<string, string>, number[]]>} */ ([
  [{ op: "chart", title: "Big", goal: "ship" }, [0, 1]],
  [{ op: "list" }, [2]],
  [{ op: "status", ref: "8" }, [3]],
  [{ op: "next", ref: "8" }, [3]],
  [{ op: "open", ref: "8", question: "q" }, [3, 4]],
  [{ op: "decide", ref: "8", name: "n", answer: "a" }, [3, 4]],
  [{ op: "fog", ref: "8", question: "q" }, [3, 4]],
  [{ op: "scope_out", ref: "8", question: "q" }, [3, 4]],
  [{ op: "slice", ref: "8", link: "#5" }, [3, 4]],
]);

test("every op that calls gh: the exact argv with an issuesRepo, today's without, never the code repo", async () => {
  fake.origin = true;
  writeFileSync(path.join(PROJECT, ".issuekit.json"), JSON.stringify({ repo: "acme-co/acme-api" }));
  for (const [input, picks] of OP_ARGV) {
    for (const bound of [false, true]) {
      settings(bound ? { issuesRepo: ISSUES } : {});
      fake.calls = [];
      const out = await call(input);
      const what = `${input.op} ${bound ? "with" : "without"} issuesRepo: ${out}`;
      const expected = picks.map((i) => today(bound ? ["-R", ISSUES] : [])[i]);
      assert.deepEqual(ghArgv(), expected, what);
      const text = JSON.stringify(ghArgv());
      assert.equal(text.includes("acme-api"), false, what);
      assert.equal(text.includes("-R"), bound, what);
    }
  }
});

test("the settings are read on every op: no block, then a block, then none, and a broken block fails that op only", async () => {
  const file = path.join(PROJECT, "design", "epics", "loc.md");
  assert.match(await call({ op: "chart", title: "Loc", goal: "ship" }), /charted \(local\)/);
  const stored = readFileSync(file);
  assert.deepEqual(ghArgv(), [], "op 1, no block: local store, no gh");
  settings({ issuesRepo: ISSUES });
  assert.match(await call({ op: "list" }), /^no open epics/);
  assert.deepEqual(ghArgv(), [today(["-R", ISSUES])[2]], "op 2: GitHub with -R");
  for (const broken of [{ issuesRepo: "not a repo" }, CUT_WITH_WORD]) {
    settings(broken);
    fake.calls = [];
    const out = await call({ op: "fog", ref: "loc", question: "q" });
    assert.ok(out.startsWith(`epic tool error: ${SETTINGS}: `), out);
    assert.deepEqual(fake.calls, [], "the broken op makes no runner call at all");
    assert.deepEqual(readFileSync(file), stored, "the local store file is byte-identical");
  }
  settings({});
  fake.calls = [];
  assert.match(await call({ op: "list" }), /^- loc$/, "op 3: today's choice, the local store");
  assert.deepEqual(ghArgv(), []);
  fake.origin = true;
  fake.calls = [];
  await call({ op: "list" });
  assert.deepEqual(ghArgv(), [today([])[2]], "op 4, with an origin: gh without -R");
  assert.deepEqual(readFileSync(file), stored, "no op after the broken one touched the file");
});

test("with an issuesRepo, chart and list never read or write the local store, even when it holds an epic", async () => {
  const dir = path.join(PROJECT, "design", "epics");
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "old.md"), "# Epic: old\n\n## Goal\n\nkept\n");
  const before = readFileSync(path.join(dir, "old.md"));
  settings({ issuesRepo: ISSUES });
  const listed = await call({ op: "list" });
  const charted = await call({ op: "chart", title: "Old", goal: "other" });
  assert.match(charted, /charted \(github\)/);
  assert.doesNotMatch(listed, /old/, "the list is the GitHub list");
  assert.deepEqual(readdirSync(dir), ["old.md"], "chart created no local file");
  assert.deepEqual(readFileSync(path.join(dir, "old.md")), before, "the local epic is unchanged");
});

test("at a workspace parent: no issuesRepo, every result carries the LOCAL note and no gh call; with one, no note", async () => {
  mkdirSync(path.join(PROJECT, "acme-api"), { recursive: true });
  mkdirSync(path.dirname(WORKSPACE), { recursive: true });
  const manifest = {
    name: "acme-api",
    path: "acme-api",
    remote: "git@github.com:acme-co/acme-api.git",
  };
  writeFileSync(WORKSPACE, JSON.stringify({ version: 1, repos: [manifest] }));
  const inputs = [{ op: "chart", title: "Loc", goal: "ship" }, { op: "list" }];
  for (const bound of [false, true]) {
    settings(bound ? { issuesRepo: ISSUES } : {});
    for (const input of inputs) {
      fake.calls = [];
      const out = await call(input);
      assert.equal(/LOCAL store/.test(out), !bound, `${input.op} bound=${bound}: ${out}`);
      assert.equal(ghArgv().length > 0, bound, `${input.op} bound=${bound}`);
    }
  }
});
