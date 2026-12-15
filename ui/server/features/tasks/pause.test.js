// The hub's go idle on the project server (#168): POST /api/pause refuses another project with
// 409 and leaves no pause, and for this project sets the owner's pause (pause.json, plus the live
// sessions' SDK ids) and answers { paused, running }. The op "pause" names the state, never "Paused" alone.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makePausePost, pauseOp, pausePath, readPause, pauseState } from "./pause.js";

const project = mkdtempSync(path.join(tmpdir(), "xm-pause-post-"));
after(() => {
  rmSync(project, { recursive: true, force: true });
});
const NOW = "2026-12-13T10:00:00.000Z";

/** POST `body` through the route; resolves with the status code and the parsed answer.
 * @param {unknown} body
 * @param {{ changed?: () => void, sessions?: Array<{ id: string | null }>, now?: string }} [o]
 * @returns {Promise<{ code: number, body: unknown }>} */
function post(body, o = {}) {
  const route = makePausePost({
    projectDir: project,
    running: () => 2,
    changed: o.changed ?? (() => {}),
    sessions: () => o.sessions ?? [],
    now: () => o.now ?? NOW,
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

test("POST /api/pause for another project answers 409 and sets no pause", async () => {
  rmSync(path.join(project, ".xenomoon"), { recursive: true, force: true });
  let changed = 0;
  const other = await post({ project: "/somewhere/else" }, { changed: () => void changed++ });
  assert.equal(other.code, 409);
  const none = await post({});
  assert.equal(none.code, 409);
  assert.equal(readPause(project), null);
  assert.equal(changed, 0);
});

test("POST /api/pause for this project sets the pause and answers paused and running", async () => {
  rmSync(path.join(project, ".xenomoon"), { recursive: true, force: true });
  let changed = 0;
  const r = await post({ project: `${project}/` }, { changed: () => void changed++ });
  assert.deepEqual(r, { code: 200, body: { paused: true, running: 2 } });
  assert.deepEqual(readPause(project), { since: NOW, by: "owner", sessions: [] });
  assert.equal(changed, 1);
});

test("go idle writes the live sessions' SDK ids, keeps the first since, and a second call replaces the list", async () => {
  rmSync(path.join(project, ".xenomoon"), { recursive: true, force: true });
  await post({ project }, { sessions: [{ id: "s1" }, { id: null }, { id: "s2" }] });
  assert.deepEqual(readPause(project), { since: NOW, by: "owner", sessions: ["s1", "s2"] });
  await post({ project }, { sessions: [{ id: "s3" }], now: "2026-12-13T11:00:00.000Z" });
  assert.deepEqual(readPause(project), { since: NOW, by: "owner", sessions: ["s3"] });
});

test("a typed pause leaves the go-idle list alone; a pause file without the field reads an empty list", async () => {
  rmSync(path.join(project, ".xenomoon"), { recursive: true, force: true });
  pauseOp("pause", project, NOW, 0);
  assert.deepEqual(readPause(project)?.sessions, []);
  await post({ project }, { sessions: [{ id: "s1" }] });
  pauseOp("pause", project, "2026-12-13T11:00:00.000Z", 0);
  assert.deepEqual(readPause(project), { since: NOW, by: "owner", sessions: ["s1"] });
  writeFileSync(pausePath(project), JSON.stringify({ since: NOW, by: "owner" }));
  assert.deepEqual(readPause(project), { since: NOW, by: "owner", sessions: [] });
  writeFileSync(pausePath(project), JSON.stringify({ since: NOW, sessions: "s1" }));
  assert.deepEqual(readPause(project)?.sessions, []);
});

test("op pause answers 'Pausing: N agents still running' while work runs, never 'Paused' alone", () => {
  rmSync(path.join(project, ".xenomoon"), { recursive: true, force: true });
  const out = pauseOp("pause", project, NOW, 2);
  assert.match(
    out,
    /^Pausing: 2 agents still running \(paused since 2026-12-13T10:00:00\.000Z\)\./,
  );
  assert.doesNotMatch(out, /^Paused/);
});

test("op pause answers 'Idle, safe to install' when nothing runs", () => {
  const out = pauseOp("pause", project, NOW, 0);
  assert.match(out, /^Idle, safe to install \(paused since /);
  assert.equal(pauseState(0), "Idle, safe to install");
});
