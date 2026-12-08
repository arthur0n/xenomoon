// A stale project identity (#140 G5): the token in the env was installed for a user the settings
// no longer name. The rule (assertIdentityCurrent) and two of its server callers: the design
// comment target and the board's flow ops. Temp folders and env objects only; no gh, no git.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assertIdentityCurrent } from "./gh-token.js";

const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "gh-stale-")));
process.env.GAME_DIR = scratch;
const store = await import("../features/tasks/tasks-store.js");
const { projectTarget, publishDesign } = await import("../features/tasks/design-publish.js");
/** @typedef {import("../../lib/types.js").FlowState} FlowState */
const MARK = process.env.XENOMOON_GH_IDENTITY;
after(() => {
  if (MARK === undefined) delete process.env.XENOMOON_GH_IDENTITY;
  else process.env.XENOMOON_GH_IDENTITY = MARK;
  rmSync(scratch, { recursive: true, force: true });
});
const BOT = { user: "acme-bot", commitEmail: "dev@example.invalid" };
const CHANGED = "the project's GitHub user changed from acme-old to acme-bot; restart the project server so every tool runs as the user the settings name"; // prettier-ignore

/** @param {unknown} settings */
function settings(settings) {
  mkdirSync(path.join(scratch, ".xenomoon"), { recursive: true });
  writeFileSync(path.join(scratch, ".xenomoon", "settings.json"), JSON.stringify(settings));
}

const ADDED = "this project now names the GitHub user acme-bot, and the project server was started without it; restart the project server"; // prettier-ignore

test("assertIdentityCurrent: block + same marker passes; another marker throws (changed)", () => {
  assert.doesNotThrow(() => {
    assertIdentityCurrent(BOT, { XENOMOON_GH_IDENTITY: "acme-bot" });
  });
  assert.throws(() => { assertIdentityCurrent(BOT, { XENOMOON_GH_IDENTITY: "acme-old" }); }, { message: CHANGED }); // prettier-ignore
});

test("assertIdentityCurrent: no block + no marker passes; a marker without a block throws (removed)", () => {
  assert.doesNotThrow(() => {
    assertIdentityCurrent(null, {});
  });
  assert.throws(() => { assertIdentityCurrent(null, { XENOMOON_GH_IDENTITY: "acme-old" }); }, { message: /^the project's GitHub user acme-old was removed from its settings; restart the project server/ }); // prettier-ignore
});

test("assertIdentityCurrent: a block with no marker throws (added after the server started)", () => {
  assert.throws(() => { assertIdentityCurrent(BOT, {}); }, { message: ADDED }); // prettier-ignore
});

test("design publish, block added after start: no gh call at all; with the marker equal it posts", () => {
  settings({ github: { ...BOT, issuesRepo: "acme-co/acme-issues" } });
  /** @type {string[]} */
  const calls = [];
  /** @type {import("../features/tasks/design-publish.js").RunFn} */
  const run = (cmd, args) => {
    calls.push(`${cmd} ${args.join(" ")}`);
    if (cmd === "git") return { status: 0, out: scratch, err: "" };
    return { status: 0, out: args.includes("POST") ? '{"id": 7}' : "[]", err: "" };
  };
  const keys = ["ui", "api", "server", "db", "external", "deploy", "test", "notDelivered"];
  const lines = Object.fromEntries(keys.map((k) => [k, "no change"]));
  const design = { lines, slices: [], approvedAt: "2026-12-07T00:00:00Z" };
  const flow = /** @type {FlowState} */ (/** @type {unknown} */ ({ issue: "84", at: "design", triage: 0, fix: 0, design })); // prettier-ignore
  delete process.env.XENOMOON_GH_IDENTITY;
  const added = publishDesign({ issue: "84", flow, projectDir: scratch }, { run });
  assert.deepEqual(added.ids, {});
  for (const f of added.failed) assert.ok(f.error.startsWith(`nothing was written: ${ADDED}`), f.error); // prettier-ignore
  assert.equal(added.failed.length, 2);
  assert.deepEqual(
    calls.filter((c) => c.startsWith("gh ")),
    [],
  );
  process.env.XENOMOON_GH_IDENTITY = "acme-bot";
  const posted = publishDesign({ issue: "84", flow, projectDir: scratch }, { run });
  assert.deepEqual(posted, { ids: { design: "7", plan: "7" }, failed: [] });
  const writes = calls.filter((c) => c.includes("POST"));
  assert.equal(writes.length, 2, calls.join(" | "));
  for (const w of writes) assert.ok(w.includes("repos/acme-co/acme-issues/issues/84/comments"), w);
});

test("the design comment target refuses a stale identity and writes nothing; a current one resolves", () => {
  settings({ github: { ...BOT, issuesRepo: "acme-co/acme-issues" } });
  /** @type {string[]} */
  const calls = [];
  /** @type {import("../features/tasks/design-publish.js").RunFn} */
  const run = (cmd, args) => {
    calls.push(`${cmd} ${args.join(" ")}`);
    return { status: 128, out: "", err: "fatal: not a git repository" };
  };
  process.env.XENOMOON_GH_IDENTITY = "acme-old";
  assert.deepEqual(projectTarget(scratch, run), { error: `nothing was written: ${CHANGED}` });
  process.env.XENOMOON_GH_IDENTITY = "acme-bot";
  assert.deepEqual(projectTarget(scratch, run), { repo: "acme-co/acme-issues" });
  assert.ok(
    calls.every((c) => c.startsWith("git rev-parse")),
    calls.join("\n"),
  );
});

test("a board flow op refuses a stale identity; the same op passes with the current one", () => {
  settings({ github: BOT });
  const now = "2026-12-07T00:01:00.000Z";
  process.env.XENOMOON_GH_IDENTITY = "acme-old";
  const stale = store.applyTaskOp({ op: "flow", issue: 140, to: "commit" }, now);
  assert.match(stale.error ?? "", /refused: the project settings cannot be read: the project's GitHub user changed from acme-old to acme-bot/); // prettier-ignore
  process.env.XENOMOON_GH_IDENTITY = "acme-bot";
  const ok = store.applyTaskOp({ op: "flow", issue: 140, to: "commit" }, now);
  assert.equal(ok.error, undefined, ok.error);
});
