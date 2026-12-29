// The owner's continue (#168): the note is written before the pause ends, each live session gets one
// continue turn, the first read removes the note, a newer pause drops the note and the unread turn,
// and POST /api/continue answers for this project only.
import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { clearPause, continueProject, isPaused, makeContinuePost, setPause } from "./pause.js";
import {
  CONTINUE_TEXT,
  notePath,
  readContinueTurns,
  readNote,
  writeNote,
} from "./continue-note.js";
import { seenPath } from "./release-notes.js";
import { tempGitRepo } from "../../core/test-git-repo.js";
import { createInbox } from "../../core/connection.js";
import { countPushes } from "../../core/turn-end.js";
import { runningCount } from "../../core/http/status.js";

const project = testTempDir("xm-continue-");
beforeEach(() => {
  rmSync(path.join(project, ".xenomoon"), { recursive: true, force: true });
});
const NOW = "2026-12-13T10:00:00.000Z";

/** A fake live session: its inbox keeps what is pushed. @param {string} key */
function session(key) {
  /** @typedef {import("./continue-note.js").SDKUserMessage} Turn */
  /** @type {Turn[]} */
  const pushed = [];
  return { key, pushed, inbox: { push: (/** @type {Turn} */ m) => void pushed.push(m) } };
}

/** What a session's query reads from `pushed` (readContinueTurns over it).
 * @param {unknown[]} pushed @returns {Promise<unknown[]>} */
async function read(pushed) {
  /** @type {unknown[]} */
  const out = [];
  async function* inbox() {
    yield* pushed;
  }
  for await (const m of readContinueTurns(inbox())) out.push(m);
  return out;
}

/** @param {unknown} m */
const textOf = (m) =>
  /** @type {{ message: { content: Array<{ text: string }> } }} */ (m).message.content[0]?.text;

/** continueProject with a release counter.
 * @param {Array<ReturnType<typeof session> & { id?: string | null }>} sessions
 * @param {Partial<Parameters<typeof continueProject>[0]>} [over] */
function cont(sessions, over = {}) {
  let released = 0;
  const r = continueProject({
    projectDir: project,
    now: NOW,
    sessions,
    release: () => void released++,
    frameworkDir: project, // not a git repo: no release notes
    ...over,
  });
  return { ...r, released: () => released };
}

test("continue writes the note before it clears the pause", () => {
  setPause(project, NOW);
  /** @type {Array<{ note: boolean, paused: boolean }>} */
  const atClear = [];
  const r = cont([], {
    clear: (dir) => {
      atClear.push({ note: readNote(dir) !== null, paused: isPaused(dir) });
      clearPause(dir);
    },
  });
  assert.deepEqual(atClear, [{ note: true, paused: true }]);
  assert.equal(readNote(project)?.id, r.note);
  assert.equal(readNote(project)?.at, NOW);
});

test("a live session gets exactly one continue turn, and reading it removes the note", async () => {
  setPause(project, NOW);
  const a = session("a");
  cont([a]);
  assert.equal(a.pushed.length, 1);
  assert.equal(textOf(a.pushed[0]), CONTINUE_TEXT);
  assert.ok(existsSync(notePath(project)), "the note stays until a session reads the turn");
  assert.equal((await read(a.pushed)).length, 1);
  assert.equal(existsSync(notePath(project)), false);
});

test("two live sessions each get the turn; the first read removes the note, a later note stays", async () => {
  setPause(project, NOW);
  const a = session("a");
  const b = session("b");
  cont([a, b]);
  assert.deepEqual([a.pushed.length, b.pushed.length], [1, 1]);
  assert.equal((await read(a.pushed)).length, 1);
  assert.equal(existsSync(notePath(project)), false);
  // A later continue's note is not removed by the older turn read late.
  const later = writeNote(project, NOW).id;
  assert.equal((await read(b.pushed)).length, 1);
  assert.equal(readNote(project)?.id, later);
});

test("a newer pause deletes the note and drops the unread continue turn", async () => {
  setPause(project, NOW);
  const a = session("a");
  cont([a]);
  setPause(project, NOW);
  assert.equal(existsSync(notePath(project)), false);
  assert.deepEqual(await read(a.pushed), []);
});

test("a continue turn dropped unread by a newer pause stops counting as running", async () => {
  setPause(project, NOW);
  const inbox = countPushes(createInbox());
  const live = { key: "live", inbox, pending: new Map(), busy: { value: false }, runningAgents: 0 };
  const status = /** @type {import("../../core/http/status.js").StatusSession} */ (/** @type {unknown} */ (live)); // prettier-ignore
  cont([/** @type {ReturnType<typeof session>} */ (/** @type {unknown} */ (live))]);
  assert.equal(runningCount([status], 0), 1);
  setPause(project, NOW);
  assert.equal(runningCount([status], 0), 0);
  inbox.push({ type: "user", parent_tool_use_id: null, message: { role: "user", content: "go" } });
  assert.equal(runningCount([status], 0), 1, "a later push still counts");
  const read = readContinueTurns(inbox.iterable)[Symbol.asyncIterator]();
  const next = /** @type {{ value?: { message: { content: unknown } } }} */ (await read.next());
  assert.equal(next.value?.message.content, "go", "the dropped turn is skipped");
  await read.return(undefined);
});

test("continue ends a typed pause and releases the held 529 retries after the pause is gone", () => {
  setPause(project, NOW);
  /** @type {boolean[]} */
  const pausedAtRelease = [];
  const r = cont([], { release: () => void pausedAtRelease.push(isPaused(project)) });
  assert.equal(r.ended, true);
  assert.equal(isPaused(project), false);
  assert.deepEqual(pausedAtRelease, [false]);
});

test("a continue with no pause answers ok, writes no note and sends nothing", () => {
  const a = session("a");
  const r = cont([a]);
  assert.deepEqual([r.ended, r.note, a.pushed.length, r.released()], [false, null, 0, 1]);
  assert.equal(existsSync(notePath(project)), false);
});

test("op continue from inside a session: no turn for that session, the others get one, the note goes", () => {
  setPause(project, NOW);
  const own = session("own");
  const other = session("other");
  cont([own, other], { caller: "own" });
  assert.deepEqual([own.pushed.length, other.pushed.length], [0, 1]);
  assert.equal(existsSync(notePath(project)), false);
});

test("the continue turn carries the framework's new commit titles once (#183)", () => {
  const fw = tempGitRepo("xm-continue-fw-");
  try {
    const old = fw.commits(["old"]);
    mkdirSync(path.dirname(seenPath(project)), { recursive: true });
    writeFileSync(seenPath(project), JSON.stringify({ commit: old }));
    fw.commits(["new title"]);
    setPause(project, NOW);
    const a = session("a");
    cont([a], { frameworkDir: fw.dir });
    assert.match(textOf(a.pushed[0]) ?? "", /^[^]+\n\n\[Framework update\][^]+\n- new title$/);
    setPause(project, NOW);
    const b = session("b");
    cont([b], { frameworkDir: fw.dir });
    assert.equal(textOf(b.pushed[0]), CONTINUE_TEXT, "shown once");
  } finally {
    fw.remove();
  }
});

/** POST `body` to /api/continue; resolves with the status code and the parsed answer.
 * @param {unknown} body @param {ReturnType<typeof session>[]} sessions
 * @param {(id: string) => unknown} [resume]
 * @returns {Promise<{ code: number, body: unknown }>} */
function post(body, sessions, resume = () => {}) {
  const route = makeContinuePost({
    projectDir: project,
    running: () => 0,
    changed: () => {},
    sessions: () => sessions,
    release: () => {},
    resume,
    run: "run-now", // a server run other than the pause's: the pause was before a restart
    now: () => NOW,
  });
  return new Promise((resolve) => {
    const req = new EventEmitter();
    let code = 0;
    const res = {
      writeHead: (/** @type {number} */ c) => {
        code = c;
      },
      end: (/** @type {string} */ text) => {
        resolve({ code, body: /** @type {unknown} */ (JSON.parse(text)) });
      },
    };
    route(/** @type {any} */ (req), /** @type {any} */ (res));
    req.emit("data", Buffer.from(JSON.stringify(body)));
    req.emit("end");
  });
}

test("POST /api/continue for another project answers 409 and leaves the pause; for this one it continues", async () => {
  setPause(project, NOW);
  const a = session("a");
  const other = await post({ project: "/somewhere/else" }, [a]);
  assert.equal(other.code, 409);
  assert.equal(isPaused(project), true);
  assert.equal(a.pushed.length, 0);
  const ok = await post({ project }, [a]);
  const note = /** @type {string} */ (readNote(project)?.id);
  assert.deepEqual(ok, { code: 200, body: { paused: false, running: 0, note, resumed: 0 } });
  assert.equal(a.pushed.length, 1);
});

/** A resume double that records each id with what the disk held at call time. */
function resumer() {
  /** @type {Array<{ id: string, note: boolean, paused: boolean }>} */
  const calls = [];
  const resume = (/** @type {string} */ id) =>
    void calls.push({ id, note: readNote(project) !== null, paused: isPaused(project) });
  return { calls, resume };
}

test("continue after a restart (pause with a list, no live session) resumes each listed id once, after the note and the clear", async () => {
  setPause(project, NOW, ["s1", "s2"]);
  const r = resumer();
  const ok = await post({ project }, [], r.resume);
  assert.deepEqual(r.calls, [
    { id: "s1", note: true, paused: false },
    { id: "s2", note: true, paused: false },
  ]);
  assert.equal(/** @type {{ resumed: number }} */ (ok.body).resumed, 2);
});

test("a resume that throws is skipped: the others still start, the answer counts only those", async () => {
  setPause(project, NOW, ["s1", "bad", "s2"]);
  /** @type {string[]} */
  const started = [];
  const warn = mock.method(console, "warn", () => {});
  const ok = await post({ project }, [], (id) => {
    if (id === "bad") throw new Error("no such session");
    started.push(id);
  });
  warn.mock.restore();
  assert.equal(ok.code, 200);
  assert.deepEqual(started, ["s1", "s2"]);
  assert.equal(/** @type {{ resumed: number }} */ (ok.body).resumed, 2);
});

test("after a restart, saved A and B with A back first: only B starts, A gets the turn (#312)", () => {
  setPause(project, NOW, ["sess-a", "sess-b"], "run-before");
  const r = resumer();
  const a = { ...session("a"), id: "sess-a" };
  const out = cont([a], { resume: r.resume, run: "run-now" });
  assert.deepEqual(
    r.calls.map((c) => c.id),
    ["sess-b"],
  );
  assert.equal(out.resumed, 1);
  assert.equal(a.pushed.length, 1, "the live one gets the continue turn as before");
});

test("in the same server run, a saved session that was stopped stays stopped (#312)", () => {
  setPause(project, NOW, ["sess-a", "sess-b"], "run-now");
  const r = resumer();
  const a = { ...session("a"), id: "sess-a" };
  const out = cont([a], { resume: r.resume, run: "run-now" });
  assert.deepEqual(r.calls, []);
  assert.equal(out.resumed, 0);
});

test("after a restart each saved session starts with its saved key hash; one with none gets none (#312)", () => {
  setPause(project, NOW, ["sess-a", "sess-b"], "run-before", { "sess-a": "hash-a" });
  /** @type {Array<[string, string | undefined]>} */
  const calls = [];
  cont([], { resume: (id, keyHash) => void calls.push([id, keyHash]), run: "run-now" });
  assert.deepEqual(calls, [
    ["sess-a", "hash-a"],
    ["sess-b", undefined],
  ]);
});

test("in the same server run with no live session, no saved session is started (#312)", () => {
  setPause(project, NOW, ["sess-a", "sess-b"], "run-now");
  const r = resumer();
  const out = cont([], { resume: r.resume, run: "run-now" });
  assert.deepEqual(r.calls, []);
  assert.equal(out.resumed, 0);
});

test("continue resumes nothing in the same server run, with no pause, or with no list", () => {
  const r = resumer();
  setPause(project, NOW, ["s1"]);
  const a = session("a");
  cont([a], { resume: r.resume });
  assert.equal(a.pushed.length, 1, "the live session gets the turn instead");
  cont([], { resume: r.resume }); // no pause any more
  setPause(project, NOW); // a typed pause: no list
  cont([], { resume: r.resume });
  assert.deepEqual(r.calls, []);
});
