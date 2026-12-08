// projectTarget / publishDesign with the settings' `github` block (#140): the comments go to the
// issues repo, never the code repo, and no account is switched. Every git and gh call goes through
// an injected `run` stub, except the design-drop poster, which runs a fake `gh` script placed first on
// PATH (no network, never the real gh). GAME_DIR is one temp project set before design-drop loads.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { projectTarget, publishDesign } from "./design-publish.js";
import { realOr } from "../../cli/issuekit-lib.js";
import { markOf } from "../../../lib/issue-texts.js";
import { asProjectServer, startedOn } from "../../core/gh-identity-test-support.js";

after(asProjectServer(undefined)); // puts back this run's marker; each settings write below sets it (#140)

/** @typedef {import("../../../lib/types.js").FlowState} FlowState */

const CODE = "acme-co/acme-api";
const ISSUES = "acme-co/acme-issues";
// Unparseable settings text: only the one holding the word "github" may carry a block, so only it stops.
const CUT_WITH_WORD = '{ "github": { "user": "acme-bot", ';
const CUT_NO_WORD = "{ not json";

/** @type {FlowState} */
const FLOW = {
  issue: "84",
  at: "design",
  triage: 0,
  fix: 0,
  design: {
    lines: {
      ui: "no change",
      api: "no change",
      server: "one function",
      db: "no change",
      external: "no change",
      deploy: "no change",
      test: "unit tests",
      notDelivered: "none",
    },
    slices: [{ n: 1, title: "First", text: "do one", done: false }],
    approvedAt: "2026-11-28T10:00:00Z",
  },
};

/** Writes a project's `.issuekit.json` (`kit`: an object, raw text, or null for none) and settings
 * file (`settings`: an object, raw text, or null for none) into `dir`.
 * @param {string} dir @param {object | string | null} settings @param {object | string | null} kit */
function bind(dir, settings, kit) {
  const text = (/** @type {object | string} */ v) =>
    typeof v === "string" ? v : JSON.stringify(v);
  rmSync(path.join(dir, ".xenomoon"), { recursive: true, force: true });
  rmSync(path.join(dir, ".issuekit.json"), { force: true });
  if (kit !== null) writeFileSync(path.join(dir, ".issuekit.json"), text(kit));
  mkdirSync(path.join(dir, ".xenomoon"));
  if (settings !== null)
    writeFileSync(path.join(dir, ".xenomoon", "settings.json"), text(settings));
  startedOn(path.join(dir, ".xenomoon", "settings.json")); // the server as started on it (#140)
}

const KIT = { repo: CODE, ghUser: "acme-bot" };

/** A bound project dir: by default `.issuekit.json` naming the code repo and pinning `acme-bot`.
 * @param {object | string | null} settings @param {object | string | null} [kit] */
function project(settings, kit = KIT) {
  const dir = realOr(mkdtempSync(path.join(tmpdir(), "xeno-pub-issues-")));
  bind(dir, settings, kit);
  return dir;
}

/** @param {Record<string, unknown>} [extra] */
const block = (extra = {}) => ({
  github: { user: "acme-bot", commitEmail: "dev@example.invalid", ...extra },
});

/** A `run` stub answering like git and gh; both repos hold an issue 84. @param {string} dir */
function stubRun(dir) {
  /** @type {string[]} */
  const calls = [];
  /** @type {import("./design-publish.js").RunFn} */
  const run = (cmd, args) => {
    const line = [cmd, ...args].join(" ");
    calls.push(line);
    const ok = (/** @type {string} */ out) => ({ status: 0, out, err: "" });
    if (cmd === "git") return ok(dir);
    if (line.includes("-X POST")) return ok('{"id": 7}');
    return ok("[]");
  };
  return { calls, run };
}

void test("issuesRepo set: both comments go to the issues repo, never the code repo, and no account is switched", () => {
  const dir = project(block({ issuesRepo: ISSUES }));
  const s = stubRun(dir);
  const r = publishDesign({ issue: "84", flow: FLOW, projectDir: dir }, { run: s.run });
  assert.deepEqual(r, { ids: { design: "7", plan: "7" }, failed: [] });
  const writes = s.calls.filter((c) => c.includes("-X POST"));
  assert.equal(writes.length, 2, s.calls.join(" | "));
  for (const w of writes) assert.ok(w.includes(`repos/${ISSUES}/issues/84/comments`), w);
  assert.ok(!s.calls.some((c) => c.includes(CODE)), s.calls.join(" | "));
  assert.ok(!s.calls.some((c) => c.includes("auth switch")), s.calls.join(" | "));
});

void test("projectTarget (design-drop's poster too) returns the issues repo when set", () => {
  const dir = project(block({ issuesRepo: ISSUES }));
  assert.deepEqual(projectTarget(dir, stubRun(dir).run), { repo: ISSUES });
});

void test("a github block without issuesRepo: today's repo (the code repo), and still no account switch", () => {
  const dir = project(block());
  const s = stubRun(dir);
  assert.deepEqual(projectTarget(dir, s.run), { repo: CODE });
  assert.ok(!s.calls.some((c) => c.includes("auth switch")), s.calls.join(" | "));
});

void test("no github block: the .issuekit.json ghUser is still switched to", () => {
  const dir = project(null);
  const s = stubRun(dir);
  assert.deepEqual(projectTarget(dir, s.run), { repo: CODE });
  assert.ok(s.calls.includes("gh auth switch --user acme-bot"), s.calls.join(" | "));
});

void test("a broken github block: nothing is written, both kinds fail naming the settings file", () => {
  const dir = project({ github: { user: "acme-bot" } });
  const s = stubRun(dir);
  const r = publishDesign({ issue: "84", flow: FLOW, projectDir: dir }, { run: s.run });
  assert.deepEqual(r.ids, {});
  assert.equal(r.failed.length, 2);
  for (const x of r.failed) {
    assert.match(
      x.error,
      /^nothing was written: .*\.xenomoon\/settings\.json: "github\.commitEmail"/,
    );
  }
  assert.ok(!s.calls.some((c) => c.startsWith("gh ")), s.calls.join(" | "));
});

/** The gh lines of a run's calls. @param {string[]} calls */
const ghOf = (calls) => calls.filter((c) => c.startsWith("gh "));

/** A `run` stub that answers the whole write path of a publication, whichever repo it names: a saved
 * comment 5 is a Design record on issue 84 of the repo in its path; the list holds `listed`; a POST
 * answers id 7. @param {string} dir @param {object[]} listed */
function apiRun(dir, listed) {
  /** @type {string[]} */
  const calls = [];
  /** @type {import("./design-publish.js").RunFn} */
  const run = (cmd, args) => {
    const line = [cmd, ...args].join(" ");
    calls.push(line);
    const ok = (/** @type {string} */ out) => ({ status: 0, out, err: "" });
    if (cmd === "git") return ok(dir);
    if (line.includes("-X POST")) return ok('{"id": 7}');
    if (line.includes("-X PATCH") || line.startsWith("gh auth")) return ok("");
    const saved = /^gh api repos\/(.+)\/issues\/comments\/5$/.exec(line);
    if (saved) {
      const issue_url = `https://api.github.com/repos/${saved[1]}/issues/84`;
      return ok(JSON.stringify({ issue_url, body: `${markOf("design")}\nold` }));
    }
    return ok(JSON.stringify(line.includes("--slurp") ? [listed] : []));
  };
  return { calls, run };
}

/** Every gh call a publication makes, by path: GET a saved comment, PATCH it, list the comments,
 * PATCH the one found, POST a new one. Nothing else exists in issuekit-record's upsert. @param {string} r */
const API = (r) => ({
  getSaved: `gh api repos/${r}/issues/comments/5`,
  patchSaved: `gh api -X PATCH repos/${r}/issues/comments/5 --input -`,
  list: `gh api repos/${r}/issues/84/comments --paginate --slurp`,
  patchFound: `gh api -X PATCH repos/${r}/issues/comments/9 --input -`,
  post: `gh api -X POST repos/${r}/issues/84/comments --input -`,
});

/** Both write paths: design saved (GET, PATCH) and plan found by its mark (list, PATCH); then nothing
 * saved or found (list, POST) for both kinds. Returns every call, in order, per run.
 * @param {string} dir */
function bothPaths(dir) {
  const found = apiRun(dir, [{ id: 9, body: `${markOf("plan")}\nold` }]);
  const flow = { ...FLOW, published: { design: "5" } };
  publishDesign({ issue: "84", flow, projectDir: dir }, { run: found.run });
  const fresh = apiRun(dir, []);
  publishDesign({ issue: "84", flow: FLOW, projectDir: dir }, { run: fresh.run });
  return { found: ghOf(found.calls), fresh: ghOf(fresh.calls) };
}

/** @param {string} r @param {string[]} [before] the account calls that come first */
const expected = (r, before = []) => {
  const a = API(r);
  return {
    found: [...before, a.getSaved, a.patchSaved, a.list, a.patchFound],
    fresh: [...before, a.list, a.post, a.list, a.post],
  };
};

const SWITCH = "gh auth switch --user acme-bot";

void test("every gh call of a publication, saved/found/new, names the issues repo and never the code repo", () => {
  const dir = project(block({ issuesRepo: ISSUES }));
  const got = bothPaths(dir);
  assert.deepEqual(got, expected(ISSUES));
  assert.ok(!JSON.stringify(got).includes(CODE), "the code repo is in an argv");
});

void test("a github block without issuesRepo: every gh call is today's, on the code repo, with no switch", () => {
  assert.deepEqual(bothPaths(project(block())), expected(CODE));
});

void test("no github block, no ghUser: every gh call is today's, on the code repo", () => {
  assert.deepEqual(bothPaths(project(null, { repo: CODE })), expected(CODE));
});

void test("no github block with ghUser: the switch is the first gh call, then today's calls", () => {
  assert.deepEqual(bothPaths(project(null)), expected(CODE, [SWITCH]));
});

void test("a github block wins over ghUser: with or without issuesRepo the runner never sees an account call", () => {
  for (const extra of [{}, { issuesRepo: ISSUES }]) {
    const dir = project(block(extra));
    const { found, fresh } = bothPaths(dir);
    for (const c of [...found, ...fresh])
      assert.ok(!c.includes("auth switch") && !c.includes("api user"), c);
  }
});

void test("settings are read per call: no block switches, a block does not, removing it switches again", () => {
  const dir = project(null);
  /** @param {string} what @param {string[]} first */
  const publish = (what, first) => {
    const s = apiRun(dir, []);
    publishDesign({ issue: "84", flow: FLOW, projectDir: dir }, { run: s.run });
    assert.deepEqual(ghOf(s.calls).slice(0, first.length), first, what);
    return ghOf(s.calls);
  };
  const a = publish("no block", [SWITCH]);
  assert.equal(a.filter((c) => c.includes("auth switch")).length, 1);
  bind(dir, block({ issuesRepo: ISSUES }), KIT);
  const b = publish("block", [API(ISSUES).list]);
  assert.ok(!b.some((c) => c.includes("auth switch") || c.includes(CODE)), b.join(" | "));
  bind(dir, null, KIT);
  const c = publish("block removed", [SWITCH]);
  assert.ok(
    c.every((x) => !x.includes(ISSUES)),
    c.join(" | "),
  );
  assert.equal(c[1], API(CODE).list);
});

void test("no github block, the ghUser cannot be activated: nothing is written, as today; with a block the switch is never tried", () => {
  const dir = project(null);
  const base = apiRun(dir, []).run;
  /** @type {string[]} */
  const calls = [];
  /** @type {import("./design-publish.js").RunFn} */
  const run = (cmd, args, o) => {
    calls.push([cmd, ...args].join(" "));
    return args[0] === "auth" ? { status: 1, out: "", err: "no such account" } : base(cmd, args, o);
  };
  const r = publishDesign({ issue: "84", flow: FLOW, projectDir: dir }, { run });
  assert.deepEqual(r.ids, {});
  for (const x of r.failed)
    assert.match(x.error, /^nothing was written: pinned gh identity "acme-bot"/);
  assert.ok(!calls.some((c) => c.includes("-X")), calls.join(" | "));
  bind(dir, block(), KIT);
  const again = publishDesign({ issue: "84", flow: FLOW, projectDir: dir }, { run });
  assert.deepEqual(again.ids, { design: "7", plan: "7" });
});

/** The three bindings that exist but cannot be read: the settings file the error must name, and what
 * to write. @type {{ name: string, settings: object | string | null, kit: object | string, file: RegExp }[]} */
const BROKEN = [
  {
    name: "a github block without user",
    settings: { github: { commitEmail: "dev@example.invalid" } },
    kit: KIT,
    file: /\.xenomoon\/settings\.json: "github\.user"/,
  },
  {
    name: "a settings file with invalid JSON",
    settings: CUT_WITH_WORD,
    kit: KIT,
    file: /\.xenomoon\/settings\.json/,
  },
  {
    name: "an .issuekit.json with invalid JSON",
    settings: null,
    kit: "{ not json",
    file: /\.issuekit\.json is not valid JSON/,
  },
];

for (const b of BROKEN) {
  void test(`${b.name}: publishDesign makes no gh call, fails both kinds and names the file`, () => {
    const dir = project(b.settings, b.kit);
    const s = apiRun(dir, []);
    const r = publishDesign({ issue: "84", flow: FLOW, projectDir: dir }, { run: s.run });
    assert.deepEqual(r.ids, {});
    assert.deepEqual(
      r.failed.map((x) => x.kind),
      ["design", "plan"],
    );
    for (const x of r.failed)
      assert.match(x.error, new RegExp(`^nothing was written: .*${b.file.source}`));
    assert.deepEqual(ghOf(s.calls), []);
  });
}

// ── the design-drop poster, through its real entry (design-drop.js defaultPostDrop) ──────────────
// It runs the real runner, so a fake `gh` first on PATH logs every call; GAME_DIR is a git project.
const root = realOr(mkdtempSync(path.join(tmpdir(), "xeno-drop-issues-")));
const home = path.join(root, "proj");
mkdirSync(home);
mkdirSync(path.join(root, "bin"));
const ghLog = path.join(root, "gh.log");
writeFileSync(path.join(root, "bin", "gh"), `#!/bin/sh\necho "$*" >> "${ghLog}"\ncat >/dev/null\n`);
chmodSync(path.join(root, "bin", "gh"), 0o755);
process.env.PATH = `${path.join(root, "bin")}${path.delimiter}${process.env.PATH ?? ""}`;
process.env.GAME_DIR = home;
const { spawnSync } = await import("node:child_process");
const init = spawnSync("git", ["init", "-q"], { cwd: home, encoding: "utf8" });
assert.equal(init.status, 0, `git init failed: ${init.stderr} ${String(init.error)}`);
const { defaultPostDrop } = await import("../../mcp-tools/design-drop.js");
const { PROJECT_DIR } = await import("../../core/config.js");

/** The poster's result and the gh lines it ran. @param {object | string | null} settings
 * @param {object | string | null} kit */
function drop(settings, kit) {
  assert.equal(PROJECT_DIR, home, "design-drop read another project dir than the test's");
  bind(home, settings, kit);
  writeFileSync(ghLog, "");
  const res = defaultPostDrop({ issue: "84", body: "Dropped F1" });
  return { res, calls: readFileSync(ghLog, "utf8").split("\n").filter(Boolean) };
}

const comment = (/** @type {string} */ r) => `issue comment 84 --repo ${r} --body-file -`;

void test("design-drop with issuesRepo: the one gh call is the comment on the issues repo, no switch", () => {
  const d = drop(block({ issuesRepo: ISSUES }), KIT);
  assert.deepEqual(d.res, { ok: true });
  assert.deepEqual(d.calls, [comment(ISSUES)]);
});

void test("design-drop with a block and no issuesRepo: the comment goes to the code repo, no switch", () => {
  const d = drop(block(), KIT);
  assert.deepEqual(d.res, { ok: true });
  assert.deepEqual(d.calls, [comment(CODE)]);
});

void test("design-drop with no block: the ghUser switch comes before the comment, as before", () => {
  const d = drop(null, KIT);
  assert.deepEqual(d.res, { ok: true });
  assert.deepEqual(d.calls, ["auth switch --user acme-bot", comment(CODE)]);
});

for (const b of BROKEN) {
  void test(`design-drop with ${b.name}: no gh call, the error names the file`, () => {
    const d = drop(b.settings, b.kit);
    assert.ok("error" in d.res, JSON.stringify(d.res));
    assert.match(d.res.error, new RegExp(`^nothing was written: .*${b.file.source}`));
    assert.deepEqual(d.calls, []);
  });
}

void test("a settings file with invalid JSON and no word github is no block: the ghUser switch, then today's calls on the code repo", () => {
  assert.deepEqual(bothPaths(project(CUT_NO_WORD)), expected(CODE, [SWITCH]));
  const d = drop(CUT_NO_WORD, KIT);
  assert.deepEqual(d.res, { ok: true });
  assert.deepEqual(d.calls, ["auth switch --user acme-bot", comment(CODE)]);
});
