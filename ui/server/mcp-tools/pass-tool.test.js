// The owner pass (#173, #239: no issue needed): the search-word and report checks, the older-issue
// search (a fake gh, never the network), every refusal before any card, the card's exact text, "No" and typed words
// running nothing, one yes = one run, the folder's real path fixed when the card opens, what a run's
// exit does to the issue's blocked record, and the caller label handed over by the real canUseTool.
// gh, the pause, the blocked store and the run are injected; the folder check and the destructive
// guards are the real ones (the guard hooks run in bash).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync, unlinkSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";

const project = testTempDir("xm-pass-");
const outside = testTempDir("xm-pass-out-");
const code = path.join(project, "code");
mkdirSync(code);
const realCode = realpathSync(code);
process.env.GAME_DIR = project;

const { pass, makePassTool, PASS_TITLE } = await import("./pass-tool.js");
const { destructiveDeny, guardsBroken } = await import("./pass-tool.run.js");
const { makeWaitFor, applyAnswer } = await import("../core/connection.js");
const { makeCallerQueue, makeCanUseTool } = await import("../core/session-permissions.js");
const { renderRecord } = await import("../../lib/issue-kinds.js");

/** @typedef {import("./pass-tool.run.js").RunResult} RunResult */

/** A fake world: what gh says, the pause, the runs, the blocked writes, the cards, the log, the
 * name lists, the owner's account and the filings (a fake gh: no network, no real issue).
 * @param {{ hits?: unknown[], ghFails?: boolean, paused?: boolean, reply?: Record<string, unknown>, result?: RunResult, onCard?: () => void,
 *   names?: { terms: string[] } | { unreadable: string }, ownerRefusal?: string, fileFails?: boolean, board?: unknown[] }} [o] */
function world(o = {}) {
  /** @type {{ cmd: string, args: string[], input: string, env: Record<string, unknown>, afterRuns: number }[]} */ const filings = []; // prettier-ignore
  /** @type {string[][]} */ const searches = [];
  /** @type {{ command: string, cwd: string }[]} */ const runs = [];
  /** @type {unknown[]} */ const cleared = [];
  /** @type {Record<string, any>[]} */ const cards = [];
  /** @type {Record<string, unknown>[]} */ const logged = [];
  /** @type {Record<string, unknown>[]} */ const sent = [];
  const d = {
    waitFor: /** @type {any} */ (
      async (
        /** @type {string} */ type,
        /** @type {Record<string, any>} */ payload,
        /** @type {((reply: unknown) => unknown) | undefined} */ apply,
      ) => {
        cards.push({ type, ...payload });
        o.onCard?.();
        apply?.(o.reply ?? { allow: true });
        return o.reply ?? { allow: true };
      }
    ),
    callers: makeCallerQueue(),
    send: (/** @type {Record<string, unknown>} */ m) => void sent.push(m),
    log: (/** @type {string} */ _dir, /** @type {Record<string, unknown>} */ m) => void logged.push(m), // prettier-ignore
    projectDir: project,
    frameworkRepo: () => "owner/framework",
    gh: (/** @type {string[]} */ args) => {
      searches.push(args);
      return o.ghFails
        ? { status: 1, stdout: "" }
        : { status: 0, stdout: JSON.stringify(o.hits ?? []) };
    },
    readPause: () => (o.paused ? { since: "2026-12-11T00:00:00Z", by: "owner" } : null),
    readTasks: () => /** @type {any} */ (o.board ?? []),
    writeBlocked: (/** @type {unknown} */ issue, /** @type {unknown} */ rec) => {
      cleared.push([issue, rec]);
      return /** @type {any} */ ({ state: {}, list: [] });
    },
    destructiveDeny,
    guardsBroken: () => guardsBroken(),
    run: async (/** @type {string} */ command, /** @type {string} */ cwd) => {
      runs.push({ command, cwd });
      return o.result ?? { code: 0, output: "done\n", ms: 5, timedOut: false };
    },
    projectTerms: () => o.names ?? { terms: ["alpha-app", "alpha-site"] },
    ownerEnv: () => (o.ownerRefusal ? { refusal: o.ownerRefusal } : { env: { GH_TOKEN: "owner-token" } }), // prettier-ignore
    fileRun: (
      /** @type {string} */ cmd,
      /** @type {string[]} */ args,
      /** @type {{ input: string, env: Record<string, unknown> }} */ opts,
    ) => {
      filings.push({ cmd, args, input: opts.input, env: opts.env, afterRuns: runs.length });
      return o.fileFails
        ? { status: 1, out: "", err: "HTTP 502" }
        : { status: 0, out: "https://example.invalid/issues/9", err: "" };
    },
  };
  return { d, runs, cleared, cards, logged, sent, searches, filings };
}

const REPORT = { title: "No tool renames a local branch", whatHappened: "git branch -m was refused", expected: "a way to rename it" }; // prettier-ignore
const INPUT = { issue: 42, command: "gh pr merge 7 --squash", cwd: code, refusal: "refused by the gate", searchWords: "branch rename", report: REPORT }; // prettier-ignore
/** The issue the card shows of REPORT, and files: the intake body `issuekit new` files. */
const FILE = { title: REPORT.title, body: renderRecord("intake", { whatHappened: REPORT.whatHappened, expected: REPORT.expected }, { issue: 1 }) }; // prettier-ignore
/** What the card shows of INPUT when no older issue is found. */
const SHOWN = { title: PASS_TITLE, issue: 42, command: INPUT.command, cwd: realCode, refusal: INPUT.refusal, file: FILE }; // prettier-ignore
/** The card's input with no file part (an older issue found). @param {Record<string, unknown>} s */
const noFilePart = ({ file: _f, ...rest }) => rest;

/** The first card's file part, as the card got it. @param {Record<string, any>[]} cards
 * @returns {{ file?: { title: string, body: string }, noFile?: string }} */
function fileParts(cards) {
  /** @type {unknown} */
  const input = cards[0]?.input;
  return /** @type {{ file?: { title: string, body: string }, noFile?: string }} */ (input ?? {});
}

/** @param {{ content: unknown[] }} r */
const text = (r) => r.content.map((c) => /** @type {{ text?: string }} */ (c).text ?? "").join("");

test("search words that are not 2 to 4 words, or a report with an empty part, are refused", async () => {
  for (const [input, want] of /** @type {const} */ ([
    [{ ...INPUT, searchWords: "rename" }, /searchWords must be 2 to 4 words .* \(it has 1\)/],
    [{ ...INPUT, searchWords: "a b c d e" }, /searchWords must be 2 to 4 words .* \(it has 5\)/],
    [{ ...INPUT, report: { ...REPORT, expected: " " } }, /empty: expected/],
  ])) {
    const w = world();
    const r = text(await pass(/** @type {any} */ (input), "main", /** @type {any} */ (w.d)));
    assert.match(r, want);
    assert.deepEqual([w.cards.length, w.runs.length, w.searches.length], [0, 0, 0]);
  }
});

test("no issue needed: the card opens with no issue, the run clears no blocked mark", async () => {
  const { issue: _none, ...noIssue } = INPUT;
  const w = world();
  const r = text(await pass(noIssue, "main", /** @type {any} */ (w.d)));
  const { issue: _gone, ...shown } = SHOWN;
  assert.deepEqual(w.cards[0]?.input, shown);
  assert.equal(w.runs.length, 1);
  assert.deepEqual(w.cleared, []);
  assert.match(r, /Call the flow's own tool again \(for example publish\)/);
});

test("#331: raw gh that opens an issue is refused before any card; another gh command opens the card", async () => {
  for (const command of [
    "gh issue create -R acme/x --title t --body b",
    "gh -R acme/x issue create --title t",
    "cd x; gh issue new",
  ]) {
    // prettier-ignore
    const w = world();
    const r = text(await pass({ ...INPUT, command }, "main", /** @type {any} */ (w.d)));
    assert.match(r, /A pass never opens an issue with raw gh: `issuekit new` opens it/, command);
    assert.deepEqual([w.cards.length, w.runs.length], [0, 0], command);
  }
  const w = world();
  await pass({ ...INPUT, command: "gh issue view 3 --comments" }, "main", /** @type {any} */ (w.d)); // prettier-ignore
  assert.equal(w.cards.length, 1);
});

/** An open issue of the framework repo, as gh search gives it. */
const OPEN_HIT = { number: 194, title: "branch rename refused", state: "OPEN", isPullRequest: false, repository: { nameWithOwner: "owner/framework" } }; // prettier-ignore
/** The line the card shows and adds to an open issue found, word for word. */
const LINE = `Seen again — ${REPORT.title} — what happened: ${REPORT.whatHappened} — expected: ${REPORT.expected}`; // prettier-ignore
/** What the card shows of INPUT when the open issue OPEN_HIT is found. */
const SHOWN_ADD = { ...noFilePart(SHOWN), older: { number: 194, title: OPEN_HIT.title, state: "open" }, addTo: { number: 194, line: LINE } }; // prettier-ignore

test("one title search for open issues in the framework repo; an open issue found is on the card with the line to add", async () => {
  const w = world({ hits: [OPEN_HIT] });
  await pass(INPUT, "main", /** @type {any} */ (w.d));
  assert.deepEqual(w.searches, [["search", "issues", "branch", "rename", "-R", "owner/framework", "--match", "title", "--state", "open", "--json", "number,title,state,isPullRequest,repository", "--limit", "1"]]); // prettier-ignore
  assert.deepEqual(w.cards[0]?.input, SHOWN_ADD);
});

test("a closed issue, a pull request or an issue of another repo is no hit: the card offers a new issue", async () => {
  for (const hit of [
    { ...OPEN_HIT, state: "CLOSED" },
    { ...OPEN_HIT, isPullRequest: true },
    { ...OPEN_HIT, repository: { nameWithOwner: "other/framework" } },
    { number: 194, title: "branch rename refused", state: "OPEN" },
  ]) {
    const w = world({ hits: [hit] });
    await pass(INPUT, "main", /** @type {any} */ (w.d));
    assert.deepEqual(w.cards[0]?.input, SHOWN);
  }
});

test("search words that are not plain words (an option, a qualifier) are refused before any search or card", async () => {
  for (const searchWords of ["--repo other/x", "rename repo:other/x", "branch -R"]) {
    const w = world();
    const r = text(await pass({ ...INPUT, searchWords }, "main", /** @type {any} */ (w.d)));
    assert.match(r, /^searchWords must be plain words/);
    assert.deepEqual([w.cards.length, w.runs.length, w.searches.length], [0, 0, 0]);
  }
});

test("an open issue found, file click: the command runs once, then the shown line is added there as a comment with the owner env", async () => {
  const w = world({ hits: [OPEN_HIT], reply: { allow: true, values: { file: true } } });
  const r = text(await pass(INPUT, "main", /** @type {any} */ (w.d)));
  assert.equal(w.runs.length, 1);
  const [f] = w.filings;
  assert.deepEqual([w.filings.length, f?.afterRuns], [1, 1]);
  assert.deepEqual([f?.cmd, f?.args], ["gh", ["issue", "comment", "194", "-R", "owner/framework", "--body-file", "-"]]); // prettier-ignore
  assert.equal(f?.input, LINE, "the comment is the line the card showed");
  assert.deepEqual(f?.env, { GH_TOKEN: "owner-token" });
  assert.match(r, /Added the line to #194 as the owner showed it: https:\/\/example\.invalid\/issues\/9$/); // prettier-ignore
});

/** INPUT with no command: no cwd, no refusal. */
const { command: _c, cwd: _w, refusal: _r, ...NO_CMD } = INPUT;
const FILE_SHOWN = { title: "File a framework issue", issue: 42, file: FILE };

test("no command: no folder or guard check, the card shows the issue only; File posts exactly it and runs nothing", async () => {
  const w = world({ reply: { allow: true, values: { file: true } } });
  w.d.guardsBroken = () => "the destructive-command check cannot run on this machine: x.sh";
  const r = text(await pass(NO_CMD, "main", /** @type {any} */ (w.d)));
  assert.deepEqual(w.cards[0]?.input, FILE_SHOWN);
  assert.equal(w.runs.length, 0);
  const [f] = w.filings;
  assert.deepEqual([f?.cmd, f?.args, f?.input], ["gh", ["issue", "create", "-R", "owner/framework", "--title", FILE.title, "--body-file", "-"], FILE.body]); // prettier-ignore
  assert.equal(r, "Filed the framework issue as the owner showed it: https://example.invalid/issues/9"); // prettier-ignore
  assert.deepEqual(w.cleared, [], "no run, no blocked mark cleared");
});

test("no command, an open issue found: the card shows #N and the line; File adds it there", async () => {
  const w = world({ hits: [OPEN_HIT], reply: { allow: true, values: { file: true } } });
  const r = text(await pass(NO_CMD, "main", /** @type {any} */ (w.d)));
  const { file: _f, ...rest } = FILE_SHOWN;
  assert.deepEqual(w.cards[0]?.input, { ...rest, older: SHOWN_ADD.older, addTo: SHOWN_ADD.addTo });
  assert.deepEqual([w.runs.length, w.filings[0]?.args[1], w.filings[0]?.input], [0, "comment", LINE]); // prettier-ignore
  assert.match(r, /^Added the line to #194/);
});

test("no command: No, typed words, or a yes with no File click post nothing", async () => {
  for (const reply of [
    { allow: false },
    { allow: false, values: { words: "not now" } },
    { allow: true },
  ]) {
    const w = world({ reply });
    const r = text(await pass(NO_CMD, "main", /** @type {any} */ (w.d)));
    assert.deepEqual([w.cards.length, w.runs.length, w.filings.length], [1, 0, 0]);
    assert.match(r, /Nothing was filed\.$/);
  }
});

test("no command and nothing can be filed: refused before any card", async () => {
  /** @type {[Parameters<typeof world>[0], RegExp][]} */
  const cases = [
    [{ names: { unreadable: "the denylist file cannot be read" } }, /a name list cannot be read \(the denylist file cannot be read\)/], // prettier-ignore
    [{ names: { terms: [] } }, /no project names were found/],
    [{ ownerRefusal: "GitHub identity: the owner is not logged in" }, /the owner is not logged in/],
  ];
  for (const [o, want] of cases) {
    const w = world(o);
    const r = text(await pass(NO_CMD, "main", /** @type {any} */ (w.d)));
    assert.match(r, /^Nothing can be filed: /);
    assert.match(r, want);
    assert.match(r, /No card was shown\. Nothing was posted\.$/);
    assert.deepEqual([w.cards.length, w.filings.length], [0, 0]);
  }
});

test("command and cwd go together, and a command needs its refusal", async () => {
  for (const input of [
    { ...NO_CMD, command: "ls" },
    { ...NO_CMD, cwd: code },
    { ...INPUT, refusal: undefined },
    { ...INPUT, refusal: " " },
  ]) {
    const w = world();
    const r = text(await pass(/** @type {any} */ (input), "main", /** @type {any} */ (w.d)));
    assert.match(r, /command and cwd go together|needs the refusal/);
    assert.deepEqual([w.cards.length, w.runs.length, w.searches.length], [0, 0, 0]);
  }
});

test("right before any post the name list is read again: unreadable, empty or a name in the text posts nothing", async () => {
  const named = { ...REPORT, expected: "a way to rename it in alpha-site" };
  /** @type {[Record<string, unknown>, unknown[], unknown, RegExp][]} */
  const cases = [
    [{}, [], { unreadable: "the denylist file cannot be read" }, /a name list could not be read/],
    [{}, [OPEN_HIT], { terms: [] }, /no project names were found/],
    [{ report: named }, [], { terms: ["alpha-app", "alpha-site"] }, /the text names a known project/], // prettier-ignore
    [{ report: named }, [OPEN_HIT], { terms: ["alpha-app", "alpha-site"] }, /the text names a known project/], // prettier-ignore
  ];
  for (const [over, hits, after, want] of cases) {
    for (const base of [INPUT, NO_CMD]) {
      /** @type {Parameters<typeof world>[0]} */
      const o = { hits, names: { terms: ["alpha-app"] }, reply: { allow: true, values: { file: true } } }; // prettier-ignore
      o.onCard = () => {
        o.names = /** @type {any} */ (after);
      };
      const w = world(o);
      const r = text(await pass({ ...base, ...over }, "main", /** @type {any} */ (w.d)));
      assert.equal(w.cards.length, 1);
      assert.equal(w.filings.length, 0, "nothing posted");
      assert.match(r, /Not posted: right before the post /);
      assert.match(r, want);
      assert.doesNotMatch(r, /alpha-site/, "the answer never names the matched name");
    }
  }
});

test("a failed search still opens the card, with no older issue and the file part kept, and Run once runs", async () => {
  const w = world({ ghFails: true });
  await pass(INPUT, "main", /** @type {any} */ (w.d));
  assert.deepEqual(w.cards[0]?.input, SHOWN);
  assert.equal(w.runs.length, 1);
  assert.deepEqual(w.filings, [], "Run once alone files nothing");
});

const FILE_CLICK = { allow: true, values: { file: true } };

test("file click: the command runs once, then exactly the shown title and text are filed with the owner env", async () => {
  const w = world({ reply: FILE_CLICK });
  const r = text(await pass(INPUT, "main", /** @type {any} */ (w.d)));
  assert.equal(w.runs.length, 1);
  assert.equal(w.filings.length, 1);
  const [f] = w.filings;
  assert.equal(f?.afterRuns, 1, "filed after the run");
  const shown = fileParts(w.cards).file;
  assert.deepEqual(shown, FILE);
  assert.deepEqual([f?.cmd, f?.args], ["gh", ["issue", "create", "-R", "owner/framework", "--title", shown?.title, "--body-file", "-"]]); // prettier-ignore
  assert.equal(f?.input, shown?.body, "the body is the text the card showed");
  assert.deepEqual(f?.env, { GH_TOKEN: "owner-token" });
  assert.match(r, /Filed the framework issue as the owner showed it: https:\/\/example\.invalid\/issues\/9$/); // prettier-ignore
});

test("file click: filed also when the command failed", async () => {
  const w = world({ reply: FILE_CLICK, result: { code: 3, output: "bad\n", ms: 2, timedOut: false } }); // prettier-ignore
  const r = text(await pass(INPUT, "main", /** @type {any} */ (w.d)));
  assert.deepEqual([w.runs.length, w.filings.length], [1, 1]);
  assert.match(r, /Exit code 3 .*Filed the framework issue/s);
});

test("file click: a failed filing is told and the command is not run again", async () => {
  const w = world({ reply: FILE_CLICK, fileFails: true });
  const r = text(await pass(INPUT, "main", /** @type {any} */ (w.d)));
  assert.deepEqual([w.runs.length, w.filings.length], [1, 1]);
  assert.match(r, /Filing the framework issue failed \(HTTP 502\)\. The command is not run again/);
});

test('"No" on a card with the file button runs nothing and files nothing', async () => {
  const w = world({ reply: { allow: false } });
  await pass(INPUT, "main", /** @type {any} */ (w.d));
  assert.deepEqual(fileParts(w.cards).file, FILE);
  assert.deepEqual([w.runs.length, w.filings.length], [0, 0]);
});

test("a known project name in the report: the agent is told to reword it, no card, no search", async () => {
  const w = world();
  const report = { ...REPORT, whatHappened: "the alpha-app branch could not be renamed" };
  const r = text(await pass({ ...INPUT, report }, "main", /** @type {any} */ (w.d)));
  assert.match(r, /names a known project \(in: whatHappened\)\. Reword it/);
  assert.doesNotMatch(r, /alpha-app/, "the answer never names the matched name");
  assert.deepEqual([w.cards.length, w.runs.length, w.searches.length], [0, 0, 0]);
});

test("a known project name in the search words: reword, the fake gh is never called, no card", async () => {
  const w = world();
  const r = text(await pass({ ...INPUT, searchWords: "alpha-app rename" }, "main", /** @type {any} */ (w.d))); // prettier-ignore
  assert.match(r, /names a known project \(in: searchWords\)\. Reword it/);
  assert.doesNotMatch(r, /alpha-app/i, "the answer never names the matched name");
  assert.deepEqual([w.cards.length, w.runs.length, w.searches.length], [0, 0, 0]);
});

test("a name list that cannot be read: no search at all, the card has Run once and No with the reason", async () => {
  const w = world({ names: { unreadable: "the denylist file cannot be read" } });
  await pass(INPUT, "main", /** @type {any} */ (w.d));
  assert.deepEqual(w.searches, [], "the fake gh search is never called");
  const input = fileParts(w.cards);
  assert.equal(input.file, undefined);
  assert.match(input.noFile ?? "", /^No file button: a name list cannot be read/);
  assert.equal(w.runs.length, 1);
});

test("no file button, with the reason, when a name list cannot be read, no names are known (both: no search), or the owner is not logged in", async () => {
  /** @type {[Parameters<typeof world>[0], RegExp, number][]} */
  const cases = [
    [{ names: { unreadable: "the denylist file cannot be read" } }, /^No file button: a name list cannot be read \(the denylist file cannot be read\)/, 0], // prettier-ignore
    [{ names: { terms: [] } }, /^No file button: no project names were found/, 0],
    [{ ownerRefusal: "GitHub identity: the owner is not logged in" }, /^No file button: the framework repo owner's account cannot file it\. GitHub identity: the owner is not logged in$/, 1], // prettier-ignore
  ];
  for (const [o, want, searches] of cases) {
    const w = world({ ...o, reply: FILE_CLICK });
    await pass(INPUT, "main", /** @type {any} */ (w.d));
    assert.equal(w.searches.length, searches, "the fake gh search runs only on a read, non-empty name list"); // prettier-ignore
    const input = fileParts(w.cards);
    assert.equal(input.file, undefined);
    assert.match(input.noFile ?? "", want);
    assert.deepEqual([w.runs.length, w.filings.length], [1, 0], "a forged file answer still files nothing"); // prettier-ignore
  }
});

test("refused for a sub-agent or a background caller (no label from canUseTool)", async () => {
  const w = world();
  for (const caller of ["xenomoon:developer", "unknown"]) {
    const r = text(await pass(INPUT, caller, /** @type {any} */ (w.d)));
    assert.match(r, /Only the orchestrator asks for an owner pass/);
  }
  // Through the tool: a call with no tool_use id in its _meta has no label: refused.
  const t = makePassTool(/** @type {any} */ (w.d));
  assert.match(text(await t.handler(INPUT, {})), /Only the orchestrator/);
  // The main session's label, stored by canUseTool under the call's id, passes.
  w.d.callers.push("mcp__ui__pass", "main", "tu-1");
  const ok = text(await t.handler(INPUT, { _meta: { "claudecode/toolUseId": "tu-1" } }));
  assert.match(ok, /Ran once on the owner's approval/);
  assert.deepEqual([w.cards.length, w.runs.length], [1, 1]);
});

test("refused for a folder outside the project, a missing folder and a relative one", async () => {
  for (const cwd of [outside, path.join(project, "nope"), "code"]) {
    const w = world();
    const r = text(await pass({ ...INPUT, cwd }, "main", /** @type {any} */ (w.d)));
    assert.match(r, /not a folder of this project|does not exist|not an absolute path/);
    assert.deepEqual([w.cards.length, w.runs.length], [0, 0]);
  }
});

test("a command the destructive guards refuse is not passable", async () => {
  for (const command of ["git reset --hard HEAD", "rm -rf build", "cd x && git stash"]) {
    const w = world();
    const r = text(await pass({ ...INPUT, command }, "main", /** @type {any} */ (w.d)));
    assert.match(r, /destructive guards refuse/);
    assert.deepEqual([w.cards.length, w.runs.length], [0, 0]);
  }
});

test("refused while the project is paused", async () => {
  const w = world({ paused: true });
  const r = text(await pass(INPUT, "main", /** @type {any} */ (w.d)));
  assert.match(r, /^the pass tool refused: the owner's pause is on/);
  assert.deepEqual([w.cards.length, w.runs.length], [0, 0]);
});

test("the card carries the exact command, folder, issues and refusal, with two buttons", async () => {
  const command = `printf  'a\tb'\necho "аdmin" ${"x".repeat(3000)}`;
  const w = world();
  await pass({ ...INPUT, command }, "main", /** @type {any} */ (w.d));
  const [card] = w.cards;
  assert.equal(card?.type, "permission");
  assert.equal(card?.toolName, "mcp__ui__pass");
  assert.deepEqual(card?.buttons, ["once", "deny"]);
  assert.deepEqual(card?.input, { ...SHOWN, command });
  assert.equal(w.runs[0]?.command, command, "the run gets the stored text, byte for byte");
  assert.equal(w.logged[0]?.command, command, "the request is logged with the command");
});

test('"No" and typed words run nothing; the words go back', async () => {
  const no = world({ reply: { allow: false } });
  assert.match(text(await pass(INPUT, "main", /** @type {any} */ (no.d))), /The owner said no\. Nothing was run\./); // prettier-ignore
  const words = world({ reply: { allow: true, values: { words: "use the publish tool" } } });
  const r = text(await pass(INPUT, "main", /** @type {any} */ (words.d)));
  assert.match(r, /in these words: use the publish tool/);
  assert.deepEqual([no.runs.length, words.runs.length], [0, 0]);
});

test('"Run once" with a project issue runs once in the folder and returns exit and output; exit 0 clears the block', async () => {
  const w = world();
  const r = text(await pass(INPUT, "main", /** @type {any} */ (w.d)));
  assert.deepEqual(w.runs, [{ command: INPUT.command, cwd: realCode }]);
  assert.match(r, /Exit code 0 after 5 ms\.\n\nOutput:\ndone/);
  assert.match(r, /Call the flow's own tool for #42 again \(for example publish\): it checks what is true now\. This pass wrote no QA, review or publish receipt\.$/); // prettier-ignore
  assert.deepEqual(w.cleared, [[42, null]]);
  assert.equal(w.sent[0]?.type, "tasks");
  const outcome = w.logged.find((m) => m.phase === "outcome");
  assert.deepEqual(outcome, { type: "pass", phase: "outcome", approved: "owner", exit: 0, ms: 5, timedOut: false }); // prettier-ignore
});

test("an issue number two open flows share, or an x#N outside a multi-repo project, is refused before any card (#265)", async () => {
  const flow = (/** @type {string} */ issue) => ({ kind: "flow", status: "open", title: "", flow: { issue } }); // prettier-ignore
  const w = world({ board: [flow("x#42"), flow("y#42")] });
  assert.match(text(await pass(INPUT, "main", /** @type {any} */ (w.d))), /^pass refused: issue #42 names 2 open flows \(x#42, y#42\)/); // prettier-ignore
  const keyed = world();
  assert.match(text(await pass({ ...INPUT, issue: "x#42" }, "main", /** @type {any} */ (keyed.d))), /^pass refused: issue "x#42" names a repo, and this project is not a multi-repo project/); // prettier-ignore
  assert.deepEqual([w.cards.length, keyed.cards.length, w.searches.length], [0, 0, 0]);
});

test("a non-zero exit keeps the block and says nothing else was done", async () => {
  const w = world({ result: { code: 3, output: "bad\n", ms: 2, timedOut: false } });
  const r = text(await pass(INPUT, "main", /** @type {any} */ (w.d)));
  assert.match(r, /Exit code 3 .*\n\nOutput:\nbad\n\n\nNothing else was done\.$/s);
  assert.deepEqual(w.cleared, []);
});

test("a second answer to the card does not run again (the real round trip)", async () => {
  const holder = { pending: new Map(), activitySeq: 0 };
  /** @type {{ type?: string, id?: number, boot?: string }[]} */ const out = [];
  const w = world();
  w.d.waitFor = makeWaitFor((m) => void out.push(/** @type {any} */ (m)), holder);
  const done = pass(INPUT, "main", /** @type {any} */ (w.d));
  await new Promise((r) => setImmediate(r));
  const msg = out.find((m) => m.type === "permission");
  assert.ok(msg?.id !== undefined);
  const id = msg.id;
  const boot = msg.boot;
  const first = applyAnswer(holder, { id, boot, payload: { allow: true } });
  const second = applyAnswer(holder, { id, boot, payload: { allow: true } });
  const third = applyAnswer(holder, { id, boot, payload: { allow: false } });
  await done;
  assert.deepEqual([first.applied, second.applied, third.applied], [true, true, false]);
  assert.equal(w.runs.length, 1);
});

test("the stored request is taken by the first answer: a second one is refused by the tool", async () => {
  const w = world();
  /** @type {unknown[]} */ const outcomes = [];
  w.d.waitFor = /** @type {any} */ (
    async (
      /** @type {string} */ _t,
      /** @type {unknown} */ _p,
      /** @type {(r: unknown) => unknown} */ apply,
    ) => {
      // prettier-ignore
      outcomes.push(apply({ allow: true }), apply({ allow: true }));
      return { allow: true };
    }
  );
  await pass(INPUT, "main", /** @type {any} */ (w.d));
  assert.deepEqual(outcomes, [{ applied: true }, { applied: false, reason: "this pass was answered already" }]); // prettier-ignore
  assert.equal(w.runs.length, 1);
});

test("refused before any card when a destructive guard cannot judge on this machine", async () => {
  const w = world();
  w.d.guardsBroken = () => "the destructive-command check cannot run on this machine: x.sh";
  const r = text(await pass(INPUT, "main", /** @type {any} */ (w.d)));
  assert.match(r, /^the destructive-command check cannot run on this machine: x\.sh/);
  assert.deepEqual([w.cards.length, w.runs.length], [0, 0]);
});

test("the card shows the folder's real path; a folder swapped while the card waits runs nothing", async () => {
  const other = path.join(project, "other");
  mkdirSync(other);
  const link = path.join(project, "link");
  symlinkSync(code, link);
  {
    const w = world({
      onCard: () => {
        unlinkSync(link);
        symlinkSync(other, link);
      },
    });
    const r = text(await pass({ ...INPUT, cwd: link }, "main", /** @type {any} */ (w.d)));
    assert.deepEqual(w.cards[0]?.input, SHOWN, "the card shows the real path");
    assert.match(r, /^The folder changed since the card opened: .* Nothing was run\.$/);
    assert.equal(w.runs.length, 0);
    // Unchanged, the run gets the real path.
    unlinkSync(link);
    symlinkSync(code, link);
    const ok = world();
    await pass({ ...INPUT, cwd: link }, "main", /** @type {any} */ (ok.d));
    assert.deepEqual(ok.runs, [{ command: INPUT.command, cwd: realCode }]);
  }
});

test("the main loop's call goes through the real canUseTool and its label reaches the card", async () => {
  const w = world();
  const canUse = makeCanUseTool({
    session: /** @type {any} */ ({ policy: "ask", autonomousActive: false }),
    sessionAllowed: new Set(),
    waitFor: /** @type {any} */ (async () => ({ allow: false })),
    log: () => undefined,
    agentByTool: new Map(),
    callers: w.d.callers,
    pausedNow: () => null,
  });
  const opts = { toolUseID: "tu-main", requestId: "r1", signal: new AbortController().signal };
  const decision = await canUse("mcp__ui__pass", INPUT, opts);
  assert.equal(decision?.behavior, "allow");
  const t = makePassTool(/** @type {any} */ (w.d));
  const r = text(await t.handler(INPUT, { _meta: { "claudecode/toolUseId": "tu-main" } }));
  assert.match(r, /Ran once on the owner's approval/);
  assert.equal(w.cards[0]?.agent, "main");
  assert.equal(w.runs.length, 1);
});
