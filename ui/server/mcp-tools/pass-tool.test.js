// The owner pass (#173): every refusal before any card, the card's exact text, "No" and typed words
// running nothing, one yes = one run, the folder's real path fixed when the card opens, what a run's
// exit does to the issue's blocked record, and the caller label handed over by the real canUseTool.
// gh, the pause, the blocked store and the run are injected; the folder check and the destructive
// guards are the real ones (the guard hooks run in bash).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const project = mkdtempSync(path.join(tmpdir(), "xm-pass-"));
const outside = mkdtempSync(path.join(tmpdir(), "xm-pass-out-"));
const code = path.join(project, "code");
mkdirSync(code);
const realCode = realpathSync(code);
process.env.GAME_DIR = project;
after(() => {
  rmSync(project, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
});

const { pass, makePassTool, PASS_TITLE } = await import("./pass-tool.js");
const { destructiveDeny, guardsBroken } = await import("./pass-tool.run.js");
const { makeWaitFor, applyAnswer } = await import("../core/connection.js");
const { makeCallerQueue, makeCanUseTool } = await import("../core/session-permissions.js");

/** @typedef {import("./pass-tool.run.js").RunResult} RunResult */

/** A fake world: what gh says, the pause, the runs, the blocked writes, the cards and the log.
 * @param {{ state?: string, ghFails?: boolean, paused?: boolean, reply?: Record<string, unknown>, result?: RunResult, onCard?: () => void }} [o] */
function world(o = {}) {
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
    gh: () =>
      o.ghFails
        ? { status: 1, stdout: "" }
        : { status: 0, stdout: JSON.stringify({ state: o.state ?? "OPEN" }) },
    readPause: () => (o.paused ? { since: "2026-12-11T00:00:00Z", by: "owner" } : null),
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
  };
  return { d, runs, cleared, cards, logged, sent };
}

const INPUT = { frameworkIssue: 9, issue: 42, command: "gh pr merge 7 --squash", cwd: code, refusal: "refused by the gate" }; // prettier-ignore

/** @param {{ content: unknown[] }} r */
const text = (r) => r.content.map((c) => /** @type {{ text?: string }} */ (c).text ?? "").join("");

test("refused without an open framework issue: no number, a closed one, gh cannot answer", async () => {
  for (const [o, input, want] of /** @type {const} */ ([
    [{}, { ...INPUT, frameworkIssue: 0 }, /no framework issue number/],
    [{ state: "CLOSED" }, INPUT, /Framework issue #9 is not open in owner\/framework/],
    [{ ghFails: true }, INPUT, /gh could not say whether framework issue #9 is open/],
  ])) {
    const w = world(o);
    const r = text(await pass(input, "main", /** @type {any} */ (w.d)));
    assert.match(r, want);
    assert.deepEqual([w.cards.length, w.runs.length], [0, 0]);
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
  assert.deepEqual(card?.input, { title: PASS_TITLE, ...INPUT, command, cwd: realCode });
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

test('"Run it once" runs once in the folder and returns exit and output; exit 0 clears the block', async () => {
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
  try {
    const w = world({
      onCard: () => {
        unlinkSync(link);
        symlinkSync(other, link);
      },
    });
    const r = text(await pass({ ...INPUT, cwd: link }, "main", /** @type {any} */ (w.d)));
    assert.deepEqual(
      w.cards[0]?.input,
      { title: PASS_TITLE, ...INPUT, cwd: realCode },
      "the card shows the real path",
    );
    assert.match(r, /^The folder changed since the card opened: .* Nothing was run\.$/);
    assert.equal(w.runs.length, 0);
    // Unchanged, the run gets the real path.
    unlinkSync(link);
    symlinkSync(code, link);
    const ok = world();
    await pass({ ...INPUT, cwd: link }, "main", /** @type {any} */ (ok.d));
    assert.deepEqual(ok.runs, [{ command: INPUT.command, cwd: realCode }]);
  } finally {
    rmSync(link, { force: true });
    rmSync(other, { recursive: true, force: true });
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
