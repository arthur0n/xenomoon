// The per-server status snapshot (#60): pure tests over hand-built LiveSession-like fakes.
// Static imports HOIST above any statement, so the env must be set via a dynamic import chain —
// config.js resolves a domain at import time and an unbound trunk would throw before the tests run.
process.env.XENOMOON_DOMAIN ??= "webapp";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const { statusPayload, statusEnv, statusName } = await import("./status.js");
const { projectName, hubName, projectState } = await import("./project-state.js");
const { startSetup } = await import("../first-boot.js");

/** @typedef {import("./status.js").StatusSession} StatusSession */

const ENV = { name: "demo", path: "/p/demo", domain: "webapp", port: 3117, pid: 42 };
const NOW = Date.UTC(2026, 10, 9, 12, 0, 0);

/** @param {Partial<{ pending: [number, unknown][], busy: boolean, lastLine: string, activity: string, runningAgents: number, activitySeq: number }>} [o]
 * @returns {StatusSession} */
function fake(o = {}) {
  return /** @type {StatusSession} */ (
    /** @type {unknown} */ ({
      pending: new Map(o.pending ?? []),
      busy: { value: o.busy ?? false },
      lastLine: o.lastLine ?? "",
      activity: o.activity ?? "",
      runningAgents: o.runningAgents ?? 0,
      activitySeq: o.activitySeq ?? 0,
    })
  );
}

/** @param {string} type @param {Record<string, unknown>} payload */
const entry = (type, payload) => ({ type, resolve: () => {}, msg: { type, id: 1, ...payload } });

test("payload has exactly the documented keys", () => {
  const keys = Object.keys(statusPayload([], NOW, ENV)).sort();
  assert.deepEqual(keys, [
    "alerts",
    "at",
    "domain",
    "lastLine",
    "name",
    "openKey",
    "path",
    "paused",
    "pid",
    "port",
    "running",
    "sessionList",
    "sessions",
    "state",
  ]);
});

test("no sessions → idle, count 0, empty lastLine, env copied", () => {
  const p = statusPayload([], NOW, ENV);
  assert.equal(p.state, "idle");
  assert.equal(p.sessions, 0);
  assert.equal(p.lastLine, "");
  assert.deepEqual(
    [p.name, p.path, p.domain, p.port, p.pid],
    ["demo", "/p/demo", "webapp", 3117, 42],
  );
});

test("idle sessions → idle with the session count", () => {
  const p = statusPayload([fake(), fake()], NOW, ENV);
  assert.equal(p.state, "idle");
  assert.equal(p.sessions, 2);
});

test("a busy turn → working", () => {
  assert.equal(statusPayload([fake(), fake({ busy: true })], NOW, ENV).state, "working");
});

test("a running sub-agent alone → working", () => {
  assert.equal(statusPayload([fake({ runningAgents: 1 })], NOW, ENV).state, "working");
});

test("waiting in one session beats working in another", () => {
  const ask = entry("ask", { input: { questions: [{ question: "Which db?" }] }, agent: "main" });
  const p = statusPayload([fake({ busy: true }), fake({ pending: [[1, ask]] })], NOW, ENV);
  assert.equal(p.state, "waiting");
});

test("cardOpen is true only while a card is open, not for working or other waits", () => {
  const ask = entry("ask", { input: { questions: [{ question: "Which db?" }] }, agent: "main" });
  const carded = statusPayload([fake({ busy: true, pending: [[1, ask]] })], NOW, ENV);
  assert.equal(carded.cardOpen, true);
  assert.equal(
    statusPayload([fake({ busy: true, runningAgents: 1 })], NOW, ENV).cardOpen,
    undefined,
  );
  assert.equal(statusPayload([fake()], NOW, ENV, ["12"]).cardOpen, undefined); // blocked waits, no card
});

test("a pending form counts as waiting and its title is the lastLine", () => {
  const form = entry("form", { input: { title: "Pick a plan", fields: [] }, agent: "main" });
  const p = statusPayload([fake({ pending: [[1, form]], lastLine: "old" })], NOW, ENV);
  assert.equal(p.state, "waiting");
  assert.equal(p.lastLine, "Pick a plan");
});

test("lastLine comes from the highest activitySeq regardless of array order", () => {
  const a = fake({ lastLine: "older", activitySeq: 3 });
  const b = fake({ lastLine: "newest", activitySeq: 9 });
  const c = fake({ lastLine: "middle", activitySeq: 5 });
  assert.equal(statusPayload([b, a, c], NOW, ENV).lastLine, "newest");
  assert.equal(statusPayload([a, c, b], NOW, ENV).lastLine, "newest");
});

test("activity comes from the most recently active session; absent when it has none", () => {
  const a = fake({ activity: "Bash npm test", activitySeq: 3 });
  const b = fake({ activity: "Edit /abs/x.js", activitySeq: 9 });
  assert.equal(statusPayload([b, a], NOW, ENV).activity, "Edit /abs/x.js");
  assert.equal(statusPayload([a, b], NOW, ENV).activity, "Edit /abs/x.js");
  const p = statusPayload([a, fake({ activitySeq: 10 })], NOW, ENV);
  assert.equal("activity" in p, false, "the newest session has no activity: no key");
  assert.equal("activity" in statusPayload([], NOW, ENV), false);
});

test("when waiting, lastLine is the pending text of the most recently active waiting session", () => {
  const ask = entry("ask", { input: { questions: [{ question: "Which db?" }] }, agent: "main" });
  const perm = entry("permission", { toolName: "Bash", input: {}, agent: "main" });
  const p = statusPayload(
    [
      fake({ pending: [[1, perm]], lastLine: "x", activitySeq: 2 }),
      fake({ pending: [[1, ask]], lastLine: "y", activitySeq: 7 }),
      fake({ busy: true, lastLine: "busy line", activitySeq: 99 }),
    ],
    NOW,
    ENV,
  );
  assert.equal(p.lastLine, "Which db?");
  const solo = statusPayload([fake({ pending: [[1, perm]], lastLine: "x" })], NOW, ENV);
  assert.equal(solo.lastLine, "Bash");
});

test("at is the ISO string of now", () => {
  assert.equal(statusPayload([], NOW, ENV).at, "2026-11-09T12:00:00.000Z");
});

test("statusEnv() is resolved once (same object on every call)", () => {
  const a = statusEnv();
  assert.equal(statusEnv(), a);
  assert.equal(a.pid, process.pid);
});

test("projectName reads package.json name, else falls back to the dir basename", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-status-"));
  try {
    assert.equal(projectName(dir), path.basename(dir));
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "my-app" }));
    assert.equal(projectName(dir), "my-app");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("statusName is the project's name in the install's projects map, else the display name", () => {
  /** @type {import("../../cli/profiles.js").ProfilesParse} */
  const profiles = {
    ok: true,
    port: null,
    projectDir: null,
    projects: { shop: { dir: "/tmp/xm-status-shop", port: 4001 } },
  };
  assert.equal(statusName(profiles, "/tmp/xm-status-shop", "/tmp/xm-install", "pkg-name"), "shop");
  assert.equal(
    statusName(profiles, "/tmp/xm-status-other", "/tmp/xm-install", "pkg-name"),
    "pkg-name",
  );
  assert.equal(
    statusName({ ok: false, reason: "bad" }, "/tmp/xm-status-shop", "/tmp/xm-install", "pkg-name"),
    "pkg-name",
  );
});

test("/api/state's name is the hub's name for the project, else its package.json name", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-status-alpha-"));
  const install = mkdtempSync(path.join(tmpdir(), "xm-status-install-"));
  try {
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "alpha-pkg" }));
    assert.equal(hubName(dir, install), "alpha-pkg");
    assert.equal(projectState(dir, install).name, "alpha-pkg");
    const map = { projects: { alpha: { dir, port: 4001 } } };
    writeFileSync(path.join(install, ".xenomoon.json"), JSON.stringify(map));
    assert.equal(hubName(dir, install), "alpha");
    assert.equal(projectState(dir, install).name, "alpha");
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(install, { recursive: true, force: true });
  }
});

test("/api/state carries the install folder as installDir, next to the project folder", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-status-beta-"));
  const install = mkdtempSync(path.join(tmpdir(), "xm-status-install-"));
  try {
    const state = projectState(dir, install);
    assert.equal(state.dir, dir);
    assert.equal(state.installDir, install);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(install, { recursive: true, force: true });
  }
});

test("/api/state says needsSetup while a project with a Claude life is not set up, and false once its setup started", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-status-setup-"));
  const plain = mkdtempSync(path.join(tmpdir(), "xm-status-plain-"));
  const install = mkdtempSync(path.join(tmpdir(), "xm-status-install-"));
  try {
    assert.equal(projectState(plain, install).needsSetup, false);
    writeFileSync(path.join(dir, "CLAUDE.md"), "# p\n");
    assert.equal(projectState(dir, install).needsSetup, true);
    assert.equal(
      startSetup(() => {}, { projectDir: dir }),
      true,
    );
    assert.equal(projectState(dir, install).needsSetup, false); // a page that connects later
  } finally {
    for (const d of [dir, plain, install]) rmSync(d, { recursive: true, force: true });
  }
});
