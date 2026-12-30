// #191: the git evidence of an outside landing (fake git: local and remote main, the words form,
// two repositories, landAfter, a failed read) and the sweep that moves the waiting task to Proof
// through the real store (a stale read is skipped). GAME_DIR is a temp project, set before import.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../../lib/test-temp-dir.js";
import { KINDS } from "../../../lib/issue-kinds.js";
import { markOf } from "../../../lib/issue-texts.js";

const root = realpathSync(testTempDir("xeno-outside-landing-"));
mkdirSync(path.join(root, ".xenomoon"), { recursive: true });
process.env.GAME_DIR = root;
const store = await import("./tasks-store.js");
const { landOutside } = await import("./tasks-store.outside-land.js");
const { makeLandingCheck, makeLandingCheckAsync, defaultFormOf, sweepLandings, realGit, realGitAsync } = await import("./outside-landing.js"); // prettier-ignore

const T0 = "2026-12-17T10:00:00Z";
const LATER = "2026-12-17T11:00:00Z";
const EARLIER = "2026-12-17T09:00:00Z";
const A = "a".repeat(40);
const B = "b".repeat(40);

/** `upstream`: main's upstream on origin (true: origin's main; a string: that remote ref);
 * `remoteMain`: refs/remotes/origin/main exists; `other`: the commits of any other ref.
 * `branches`: the branches checked out in it (main checkout and worktrees, #198); `ahead`: the
 * commit subjects of a branch that main does not have (`log main..<branch>`).
 * `mergesFail`: the read of the base repo update merges fails (#236).
 * @typedef {{ upstream?: boolean | string, remoteMain?: boolean, fetchFails?: boolean, mergesFail?: boolean, origin?: string, local?: string[][], remote?: string[][], other?: string[][], branches?: string[], ahead?: Record<string, string[]> }} FakeRepo */
/** The one fetch that brings origin's main here. */
const FETCH_MAIN = "fetch --quiet -- origin +refs/heads/main:refs/remotes/origin/main";

/** `git remote get-url origin`, `git worktree list --porcelain` (one block per checked-out
 * branch), or `git log --format=%H%x09%s main..<branch>` of a fake repo; any other call fails.
 * @param {string} dir @param {FakeRepo} r @param {string[]} args */
const listing = (dir, r, args) => {
  if (args[0] === "remote") return r.origin ? { status: 0, out: `${r.origin}\n` } : { status: 2, out: "" }; // prettier-ignore
  if (args[0] === "worktree") return { status: 0, out: (r.branches ?? []).map((b) => `worktree ${dir}\nHEAD ${A}\nbranch refs/heads/${b}\n`).join("\n") }; // prettier-ignore
  if (args[1] === "--format=%H%x09%s") return { status: 0, out: (r.ahead?.[String(args[2]).slice("main..".length)] ?? []).map((s) => `${A}\t${s}`).join("\n") }; // prettier-ignore
  // The base repo update merges (#236): none in these repos.
  if (args[1] === "--merges") return { status: r.mergesFail ? 128 : 0, out: "" };
  return { status: 1, out: "" };
};

/** A call as `calls` records it: `log` with its ref (the merges log as `merges`), `fetch` with
 * all its arguments. @param {string[]} args */
const shownOf = (args) => {
  if (args[0] === "log") return args[1] === "--merges" ? "merges" : `log ${args[4]}`;
  return args[0] === "fetch" ? `fetch ${args.slice(1).join(" ")}` : String(args[0]);
};

/** A fake git over `repos` (dir → FakeRepo); `calls` records every call (`log` with its ref,
 * `fetch` with all its arguments). origin's main has its commits only after FETCH_MAIN.
 * @param {Record<string, FakeRepo>} repos */
function fakeGit(repos) {
  /** @type {string[]} */
  const calls = [];
  /** The repos whose origin main was fetched by FETCH_MAIN. @type {Set<string>} */
  const fetched = new Set();
  /** The commits of `ref` in the fake repo `r`. @param {string} dir @param {FakeRepo} r @param {string} ref */
  const rowsOf = (dir, r, ref) =>
    (ref === "refs/heads/main" ? r.local : ref === "refs/remotes/origin/main" ? (fetched.has(dir) ? r.remote : []) : r.other) ?? []; // prettier-ignore
  /** @param {string} dir @param {string[]} args */
  const git = (dir, args) => {
    const r = repos[dir] ?? {};
    calls.push(`${path.basename(dir)} ${shownOf(args)}`);
    if (args[0] === "for-each-ref") {
      const merge = r.upstream === true ? "refs/heads/main" : r.upstream;
      return { status: 0, out: merge ? `origin\t${merge}\n` : "\n" };
    }
    if (args[0] === "rev-parse") return { status: r.remoteMain ? 0 : 1, out: "" };
    if (args[0] === "fetch") {
      if (r.fetchFails) return { status: 1, out: "" };
      if (args.join(" ") === FETCH_MAIN) fetched.add(dir);
      return { status: 0, out: "" };
    }
    if (args[0] !== "log" || args[1] !== "-F") return listing(dir, r, args);
    const grep = String(args[2]).slice("--grep=".length);
    const rows = rowsOf(dir, r, String(args[4]));
    const out = rows.filter((row) => String(row[2]).includes(grep)).map((row) => row.join("\t"));
    return { status: 0, out: out.join("\n") };
  };
  /** The same git, answering later (a promise). @param {string} dir @param {string[]} args */
  const gitAsync = async (dir, args) => {
    await Promise.resolve();
    return git(dir, args);
  };
  return { git, gitAsync, calls };
}

/** @param {Record<string, FakeRepo>} repos @param {"hash" | "words"} [form] */
const checkOver = (repos, form = "hash") =>
  makeLandingCheck({ projectDir: root, git: fakeGit(repos).git, formOf: () => form, repos: () => Object.keys(repos) }); // prettier-ignore

/** @param {Record<string, unknown>} flow */
const state = (flow = {}) => /** @type {import("../../../lib/types.js").FlowState} */ (/** @type {unknown} */ ({ issue: "7", at: "plan", triage: 0, fix: 0, ...flow })); // prettier-ignore

/** A fake gh whose comment read gives `comments` (exit `status`); `asked` records each call (#340).
 * @param {object[]} comments @param {number} [status] */
const commentsGh = (comments, status = 0) => {
  /** @type {string[]} */
  const asked = [];
  const gh = (/** @type {string} */ _dir, /** @type {string[]} */ args) => {
    asked.push(args.join(" "));
    return { status, out: status === 0 ? JSON.stringify([comments]) : "" };
  };
  return { gh, asked, ghAsync: async (/** @type {string} */ d, /** @type {string[]} */ a) => gh(d, a) }; // prettier-ignore
};

test("a commit on local main only lands the issue (no upstream, no fetch)", () => {
  const c = checkOver({ [root]: { local: [[A, LATER, "feat: x (#7)"]] } })("7", state({ landAfter: T0 })); // prettier-ignore
  assert.deepEqual(c, { ready: true, outside: { repo: root, ref: "main", sha: A } });
});

test("#283: x#7 is read in its home x only, where (#7) lands it; y is not read; a bare 7 with no home is not ready", () => {
  const X = path.join(root, "x");
  const Y = path.join(root, "y");
  const { git, calls } = fakeGit({ [X]: { local: [[A, LATER, "feat: x (#7)"]] }, [Y]: { local: [[B, LATER, "feat: y (x#7)"]] } }); // prettier-ignore
  const gh = () => ({ status: 0, out: "[]" });
  const opts = { projectDir: root, git, gh, formOf: () => /** @type {const} */ ("hash"), codeOf: () => "acme/x", repos: () => [X, Y] }; // prettier-ignore
  const c = makeLandingCheck({ ...opts, home: () => ({ dir: X }) })("x#7", state());
  assert.equal(c.ready, true, JSON.stringify(c));
  assert.match(JSON.stringify(c), new RegExp(A));
  assert.deepEqual(
    calls.filter((l) => l.startsWith("y ")),
    [],
  );
  const none = "the home repo of #7 is not known; give it with repo on op flow";
  const home = () => {
    throw new Error(none);
  };
  assert.deepEqual(makeLandingCheck({ ...opts, home })("7", state()), { ready: false, missing: none }); // prettier-ignore
});

test("#236: which commits are the base repo's cannot be read → not ready, nothing lands", () => {
  const c = checkOver({ [root]: { mergesFail: true, local: [[A, LATER, "feat: x (#7)"]] } })("7", state({ landAfter: T0 })); // prettier-ignore
  assert.equal(c.ready, false);
});

test("a commit on remote main only lands the issue, after the fetch", () => {
  const { git, calls } = fakeGit({ [root]: { upstream: true, remote: [[B, LATER, "fix: y (#7)"]] } }); // prettier-ignore
  const c = makeLandingCheck({ projectDir: root, git, formOf: () => "hash", repos: () => [root] })("7", state()); // prettier-ignore
  assert.deepEqual(c, { ready: true, outside: { repo: root, ref: "origin/main", sha: B } });
  const base = path.basename(root);
  assert.deepEqual(calls.filter((c) => / (fetch|log) /.test(c)), [`${base} ${FETCH_MAIN}`, `${base} log refs/heads/main`, `${base} log refs/remotes/origin/main`]); // prettier-ignore
});

test("main with no upstream: origin's main is fetched and searched when origin exists; else local main only", () => {
  const repos = { [root]: { origin: "git@github.com:o/code.git", remote: [[B, LATER, "fix: y (#7)"]] } }; // prettier-ignore
  const { git, calls } = fakeGit(repos);
  const c = makeLandingCheck({ projectDir: root, git, gh: commentsGh([]).gh, formOf: () => "hash", repos: () => [root] })("7", state()); // prettier-ignore
  assert.deepEqual(c, { ready: true, outside: { repo: root, ref: "origin/main", sha: B } });
  const base = path.basename(root);
  assert.deepEqual(calls.filter((c) => / (fetch|log) /.test(c)), [`${base} ${FETCH_MAIN}`, `${base} log refs/heads/main`, `${base} log refs/remotes/origin/main`]); // prettier-ignore
  const none = fakeGit({ [root]: { remote: [[B, LATER, "fix: y (#7)"]] } });
  const d = makeLandingCheck({ projectDir: root, git: none.git, formOf: () => "hash", repos: () => [root] })("7", state()); // prettier-ignore
  assert.equal(d.ready, false);
  assert.deepEqual(none.calls.filter((c) => / (fetch|log) /.test(c)), [`${base} log refs/heads/main`]); // prettier-ignore
});

test("main tracking another branch: that branch is never searched nor fetched; local main only", () => {
  const { git, calls } = fakeGit({ [root]: { upstream: "refs/heads/feature-191", other: [[B, LATER, "fix: y (#7)"]] } }); // prettier-ignore
  const c = makeLandingCheck({ projectDir: root, git, formOf: () => "hash", repos: () => [root] })("7", state()); // prettier-ignore
  assert.equal(c.ready, false);
  const base = path.basename(root);
  assert.deepEqual(
    calls.filter((c) => /fetch|log/.test(c)),
    [`${base} log refs/heads/main`],
  );
});

test("main tracking another branch: the remote's main is still searched when it is known here", () => {
  const { git, calls } = fakeGit({ [root]: { upstream: "refs/heads/feature-191", remoteMain: true, remote: [[A, LATER, "fix: y (#7)"]], other: [[B, LATER, "fix: z (#7)"]] } }); // prettier-ignore
  const c = makeLandingCheck({ projectDir: root, git, formOf: () => "hash", repos: () => [root] })("7", state()); // prettier-ignore
  assert.deepEqual(c, { ready: true, outside: { repo: root, ref: "origin/main", sha: A } });
  assert.ok(calls.every((c) => !c.includes("feature")));
  assert.ok(calls.includes(`${path.basename(root)} ${FETCH_MAIN}`));
});

test("the words form: (issue 7) lands in a project whose issues live in another repo; (#7) does not", () => {
  writeFileSync(path.join(root, ".xenomoon", "settings.json"), JSON.stringify({ github: { user: "octo-cat", commitEmail: "o@example.com", issuesRepo: "o/issues" } })); // prettier-ignore
  const repos = { [root]: { origin: "git@github.com:o/code.git", local: [[A, LATER, "feat: x (#7)"], [B, LATER, "feat: y (issue 7)"]] } }; // prettier-ignore
  const { git } = fakeGit(repos);
  assert.equal(defaultFormOf(git)(root), "words");
  const { gh, asked } = commentsGh([]);
  const c = makeLandingCheck({ projectDir: root, git, gh, repos: () => [root] })("7", state());
  assert.deepEqual(c, { ready: true, outside: { repo: root, ref: "main", sha: B } });
  assert.deepEqual(asked, ["api repos/o/issues/issues/7/comments --paginate --slurp"]); // the issues repo's comments (#340)
  writeFileSync(path.join(root, ".xenomoon", "settings.json"), "{}");
});

test("outside landing (#234): the git log filter and the reader find (#N, slice K) and (#A, #N) in both forms; #23 is not #234", () => {
  /** @type {Array<["hash" | "words", string]>} */
  const cases = [["hash", "feat: x (#7, slice 1)"], ["hash", "feat: x (#147, #7)"], ["words", "feat: x (issue 7, slice 1)"], ["words", "feat: x (issue 147, issue 7)"]]; // prettier-ignore
  for (const [form, subject] of cases) {
    const c = checkOver({ [root]: { local: [[A, LATER, subject]] } }, form)("7", state());
    assert.deepEqual(c, { ready: true, outside: { repo: root, ref: "main", sha: A } }, subject);
  }
  const { git, calls } = fakeGit({ [root]: { local: [[A, LATER, "feat: x (#234)"], [B, LATER, "feat: y (PR #23)"]] } }); // prettier-ignore
  const c = makeLandingCheck({ projectDir: root, git, formOf: () => "hash", repos: () => [root] })("23", state({ issue: "23" })); // prettier-ignore
  assert.equal(c.ready, false);
  assert.ok(calls.includes(`${path.basename(root)} log refs/heads/main`));
  const words = fakeGit({}).git;
  /** @type {string[][]} */ const seen = [];
  makeLandingCheck({ projectDir: root, git: (d, a) => (seen.push(a), words(d, a)), formOf: () => "words", repos: () => [root] })("7", state()); // prettier-ignore
  assert.ok(seen.some((a) => a.includes("--grep=issue 7")));
});

const APP = path.join(root, "alpha-app");
const SITE = path.join(root, "alpha-site");
const M = "m".repeat(40);

/** A citing PR row of `gh pr list --json` into main. @param {number} number @param {"OPEN" | "MERGED"} st */
const prRow = (number, st) => ({ number, title: "fix: site (#7)", body: "", state: st, baseRefName: "main", headRefName: "feat/7-site", headRefOid: B, ...(st === "MERGED" ? { mergeCommit: { oid: M }, mergedAt: LATER } : {}) }); // prettier-ignore

/** A fake gh: `gh pr list -R <slug>` answers `prs[slug]`; a slug in `fails` fails.
 * @param {Record<string, unknown[]>} prs @param {string[]} [fails] */
const fakeGh =
  (prs, fails = []) =>
  (/** @type {string} */ _dir, /** @type {string[]} */ args) => {
    const slug = String(args[args.indexOf("-R") + 1]);
    return fails.includes(slug) ? { status: 1, out: "" } : { status: 0, out: JSON.stringify(prs[slug] ?? []) }; // prettier-ignore
  };

/** The check over 2+ repos with a fake gh; each repo's code repo is o/<folder name>.
 * @param {Record<string, FakeRepo>} repos @param {Record<string, unknown[]>} [prs] @param {string[]} [fails] */
const checkAll = (repos, prs = {}, fails = []) =>
  makeLandingCheck({ projectDir: root, git: fakeGit(repos).git, gh: fakeGh(prs, fails), formOf: () => "hash", codeOf: (d) => `o/${path.basename(d)}`, repos: () => Object.keys(repos) }); // prettier-ignore

test("two repositories: the commit is found in the second one; the first takes no part (one entry)", () => {
  const c = checkAll({ [APP]: { local: [] }, [SITE]: { local: [[B, LATER, "feat: z (#7)"]] } })("7", state()); // prettier-ignore
  assert.deepEqual(c, { ready: true, outside: { repo: SITE, ref: "main", sha: B } });
});

test("two repositories (#198): A landed, B's citing PR open on GitHub only → not ready; B merged by squash with a leftover branch → ready, two entries", () => {
  const repos = { [APP]: { local: [[A, LATER, "feat: app (#7)"]] }, [SITE]: { local: [] } };
  const open = checkAll(repos, { "o/alpha-site": [prRow(12, "OPEN")] })("7", state());
  assert.equal(open.ready, false);
  assert.match(Reflect.get(open, "missing"), /PR #12 of o\/alpha-site is not merged/);
  const left = { ...repos, [SITE]: { local: [], branches: ["main", "feat/7-site"] } };
  const merged = checkAll(left, { "o/alpha-site": [prRow(12, "MERGED")] })("7", state());
  assert.deepEqual(merged, { ready: true, outside: [{ repo: APP, ref: "main", sha: A }, { repo: SITE, ref: "main", sha: M }] }); // prettier-ignore
});

test("two repositories (#198): a branch named for the issue with no merged PR → not ready", () => {
  const repos = { [APP]: { local: [[A, LATER, "feat: app (#7)"]] }, [SITE]: { branches: ["feat/7-site"] } }; // prettier-ignore
  const c = checkAll(repos)("7", state());
  assert.match(String(Reflect.get(c, "missing")), /branch feat\/7-site .* is not merged/);
});

test("two repositories (#198): A landed and B's fetch fails, or B's gh read fails → not ready", () => {
  const fetch = checkAll({ [APP]: { local: [[A, LATER, "feat: app (#7)"]] }, [SITE]: { upstream: true, fetchFails: true } })("7", state()); // prettier-ignore
  assert.equal(fetch.ready, false);
  assert.match(Reflect.get(fetch, "missing"), /could not be read in .*alpha-site/);
  const gh = checkAll({ [APP]: { local: [[A, LATER, "feat: app (#7)"]] }, [SITE]: {} }, {}, ["o/alpha-site"])("7", state()); // prettier-ignore
  assert.equal(gh.ready, false);
});

test("two repositories (#198): both landed on main, alpha-site also has an open citing PR → not ready naming alpha-site", () => {
  const repos = { [APP]: { local: [[A, LATER, "feat: app (#7)"]] }, [SITE]: { local: [[B, LATER, "feat: site (#7)"]] } }; // prettier-ignore
  const c = checkAll(repos, { "o/alpha-site": [prRow(12, "OPEN")] })("7", state());
  assert.equal(c.ready, false);
  assert.match(String(Reflect.get(c, "missing")), /PR #12 of o\/alpha-site is not merged/);
});

test("two repositories (#198): both landed on main, alpha-site's gh read fails → not ready", () => {
  const repos = { [APP]: { local: [[A, LATER, "feat: app (#7)"]] }, [SITE]: { local: [[B, LATER, "feat: site (#7)"]] } }; // prettier-ignore
  const c = checkAll(repos, {}, ["o/alpha-site"])("7", state());
  assert.equal(c.ready, false);
  assert.match(String(Reflect.get(c, "missing")), /could not be read in .*alpha-site/);
});

test("two repositories (#198): alpha-app landed, alpha-site's checked-out branch wip holds a commit citing the issue → not ready naming both", () => {
  const repos = { [APP]: { local: [[A, LATER, "feat: app (#7)"]] }, [SITE]: { branches: ["main", "wip"], ahead: { wip: ["feat: site (#7)"] } } }; // prettier-ignore
  const c = checkAll(repos)("7", state());
  assert.equal(c.ready, false);
  assert.match(String(Reflect.get(c, "missing")), /branch wip in .*alpha-site is not merged/);
  const other = { ...repos, [SITE]: { branches: ["main", "wip"], ahead: { wip: ["feat: other (#70)"] } } }; // prettier-ignore
  assert.equal(checkAll(other)("7", state()).ready, true);
});

test("a commit older than landAfter does not land; another issue's commit does not either", () => {
  const c = checkOver({ [root]: { local: [[A, EARLIER, "feat: x (#7)"], [B, LATER, "feat: y (#17) (#70)"]] } })("7", state({ landAfter: T0 })); // prettier-ignore
  assert.equal(c.ready, false);
});

test("a failed read is not ready and names the repo", () => {
  const c = checkOver({ [root]: { upstream: true, fetchFails: true, local: [[A, LATER, "x (#7)"]] } })("7", state()); // prettier-ignore
  assert.equal(c.ready, false);
  assert.match(Reflect.get(c, "missing"), /could not be read/);
});

/** @param {string} id @param {Record<string, unknown>} flow */
const task = (id, flow) => ({ id, title: "#7", owner: "agent", status: "in_progress", kind: "flow", created: T0, flow: { issue: "7", at: "plan", triage: 0, fix: 0, ...flow } }); // prettier-ignore
/** @param {unknown[]} list */
const board = (list) => {
  writeFileSync(path.join(root, ".xenomoon", "tasks.json"), JSON.stringify(list));
};

/** One sweep over the board with `repos`, through the asynchronous check with one fetch cache for
 * the round; `stale` replaces the read the sweep judges; `outside`: the project is built outside.
 * `gh`: the fake gh of the comment read (#340).
 * @param {Record<string, FakeRepo>} repos @param {{ stale?: unknown[], outside?: boolean, gh?: import("./outside-landing.js").AsyncGit }} [o] */
async function sweep(repos, o = {}) {
  /** @type {unknown[]} */
  const sent = [];
  const fake = fakeGit(repos);
  const check = makeLandingCheckAsync({ projectDir: root, git: fake.gitAsync, gh: o.gh, formOf: () => "hash", repos: () => Object.keys(repos), fetched: new Map() }); // prettier-ignore
  let asked = 0;
  const list = await sweepLandings({
    readTasks: () =>
      /** @type {import("../../../lib/types.js").Task[]} */ (o.stale ?? store.readTasks()),
    check: (issue, s) => {
      asked++;
      return check(issue, s);
    },
    landOutside,
    broadcast: (obj) => sent.push(obj),
    buildOutside: () => o.outside ?? true,
    log: () => {},
  });
  return { list, sent, asked, calls: fake.calls };
}

test("the sweep moves the landed task to Proof and sends the board to every page once", async () => {
  writeFileSync(path.join(root, ".xenomoon", "settings.json"), JSON.stringify({ build: "outside" })); // prettier-ignore
  board([task("t1", { landAfter: T0 })]);
  const { sent } = await sweep({ [root]: { local: [[A, LATER, "feat: x (#7)"]] } });
  const t = store.readTasks()[0];
  assert.deepEqual([t?.flow?.at, t?.flow?.outside], ["proof", { repo: root, ref: "main", sha: A }]); // prettier-ignore
  assert.equal(sent.length, 1);
});

test("the sweep skips Plan and Build in a project not built outside, and a stale task (gone or moved on)", async () => {
  const repos = { [root]: { local: [[A, LATER, "feat: x (#7)"]] } };
  for (const at of ["plan", "build"]) {
    board([task("t1", { at })]);
    const built = await sweep(repos, { outside: false });
    assert.deepEqual([built.sent, built.asked], [[], 0], at); // no git read for it at all
    assert.equal(store.readTasks()[0]?.flow?.at, at);
  }
  board([task("t1", { at: "review" })]);
  assert.deepEqual((await sweep(repos, { stale: [task("t1", {})] })).sent, []);
  assert.equal(store.readTasks()[0]?.flow?.at, "review");
  board([]);
  assert.deepEqual((await sweep(repos, { stale: [task("t1", {})] })).sent, []);
  assert.deepEqual(store.readTasks(), []);
});

test("a failed read moves nothing; the next sweep retries and moves it", async () => {
  board([task("t1", {})]);
  const repo = { upstream: true, fetchFails: true, remote: [[A, LATER, "feat: x (#7)"]] };
  assert.deepEqual((await sweep({ [root]: repo })).sent, []);
  assert.equal(store.readTasks()[0]?.flow?.at, "plan");
  repo.fetchFails = false;
  assert.equal((await sweep({ [root]: repo })).sent.length, 1);
  assert.equal(store.readTasks()[0]?.flow?.at, "proof");
});

test("a failed fetch is tried once per repository a round, not once per task", async () => {
  board([task("t1", {}), task("t2", { issue: "8" })]);
  const r = await sweep({ [root]: { upstream: true, fetchFails: true } });
  assert.equal(r.asked, 2);
  assert.deepEqual(r.calls.filter((c) => c.includes(" fetch ")), [`${path.basename(root)} ${FETCH_MAIN}`]); // prettier-ignore
});

test("the sweep does not land a task whose landAfter changed while git was read (a newer attempt)", async () => {
  writeFileSync(path.join(root, ".xenomoon", "settings.json"), JSON.stringify({ build: "outside" })); // prettier-ignore
  board([task("t1", { landAfter: T0 })]);
  const NEWER = "2026-12-17T12:00:00Z";
  const fake = fakeGit({ [root]: { local: [[A, LATER, "feat: x (#7)"]] } });
  const check = makeLandingCheckAsync({ projectDir: root, git: fake.gitAsync, formOf: () => "hash", repos: () => [root] }); // prettier-ignore
  const list = await sweepLandings({
    readTasks: store.readTasks,
    check: async (issue, s) => {
      const c = await check(issue, s);
      board([task("t1", { landAfter: NEWER })]); // Plan -> Design -> Plan during the read
      return c;
    },
    landOutside,
    broadcast: () => {},
    buildOutside: () => true,
    log: () => {},
  });
  assert.equal(list[0]?.flow?.at, "plan");
  assert.deepEqual([store.readTasks()[0]?.flow?.at, store.readTasks()[0]?.flow?.landAfter], ["plan", NEWER]); // prettier-ignore
});

const PROOF_KIND = /** @type {import("../../../lib/issue-kinds.js").KindSpec} */ (KINDS.proof);
/** A proof comment saying `result`. @param {number} id @param {string} at @param {string} result */
const proofComment = (id, at, result) => ({ id, created_at: at, body: `${markOf("proof")}\n${PROOF_KIND.heading({ result }, "")}\n` }); // prettier-ignore
const MID = "2026-12-17T09:30:00Z";
const DESIGNED = { lines: {}, slices: [], approvedAt: EARLIER };
const ORIGIN = "git@github.com:acme/x.git";

test("#340 a commit made before Plan was entered lands at Plan and at Build, naming Plan as skipped", () => {
  for (const at of ["plan", "build"]) {
    const c = checkOver({ [root]: { local: [[A, MID, "feat: x (#7)"]] } })("7", state({ at, plannedAt: T0, design: DESIGNED })); // prettier-ignore
    assert.deepEqual(c, { ready: true, outside: { repo: root, ref: "main", sha: A }, skippedSteps: ["plan"] }, at); // prettier-ignore
  }
});

test("#340 two landed repos: the oldest commit's time decides the skipped steps", () => {
  const repos = { [APP]: { local: [[A, MID, "feat: app (#7)"]] }, [SITE]: { local: [[B, LATER, "feat: site (#7)"]] } }; // prettier-ignore
  const c = checkAll(repos)("7", state({ at: "build", plannedAt: T0 }));
  assert.deepEqual(Reflect.get(c, "skippedSteps"), ["plan"]);
});

test("#340 an issue stamped at Plan before this fix (landAfter, no plannedAt) counts from its Design approval", () => {
  const old = state({ at: "build", landAfter: T0, design: DESIGNED });
  const c = checkOver({ [root]: { local: [[A, MID, "feat: x (#7)"]] } })("7", old);
  assert.deepEqual(c, { ready: true, outside: { repo: root, ref: "main", sha: A }, skippedSteps: ["plan"] }); // prettier-ignore
  const before = checkOver({ [root]: { local: [[A, "2026-12-17T08:00:00Z", "feat: x (#7)"]] } })("7", old); // prettier-ignore
  assert.match(String(Reflect.get(before, "missing")), new RegExp(`after ${EARLIER}`));
});

test("#340 a commit older than the last entry into Fix or the last return to Design does not count", () => {
  const repo = { [root]: { local: [[A, MID, "feat: x (#7)"]] } };
  const fix = checkOver(repo)("7", state({ at: "fix", fix: 1, fixBy: "code", landAfter: T0 }));
  assert.match(String(Reflect.get(fix, "missing")), new RegExp(`no commit of #7 on main after ${T0}`)); // prettier-ignore
  const back = checkOver(repo)("7", state({ at: "plan", landAfter: T0, plannedAt: LATER, design: DESIGNED })); // prettier-ignore
  assert.equal(back.ready, false);
});

test("#340 a commit older than the newest failed proof does not count, also when setup not ready came after it; a newer commit does", () => {
  const comments = [proofComment(10, T0, "failed"), proofComment(11, LATER, "setup not ready")];
  const flow = state({ at: "build", plannedAt: EARLIER });
  const old = { [root]: { origin: ORIGIN, local: [[A, MID, "feat: x (#7)"]] } };
  const { gh, asked } = commentsGh(comments);
  const c = makeLandingCheck({ projectDir: root, git: fakeGit(old).git, gh, formOf: () => "hash", repos: () => [root] })("7", flow); // prettier-ignore
  assert.match(String(Reflect.get(c, "missing")), new RegExp(`after ${T0} \\(its newest failed proof, ${T0}, needs a new commit\\)`)); // prettier-ignore
  assert.deepEqual(asked, ["api repos/acme/x/issues/7/comments --paginate --slurp"]);
  const fresh = { [root]: { origin: ORIGIN, local: [[A, MID, "feat: x (#7)"], [B, LATER, "fix: x (#7)"]] } }; // prettier-ignore
  const d = makeLandingCheck({ projectDir: root, git: fakeGit(fresh).git, gh, formOf: () => "hash", repos: () => [root] })("7", flow); // prettier-ignore
  assert.deepEqual(d, { ready: true, outside: { repo: root, ref: "main", sha: B } });
});

test("#340 a proof comment edited to failed counts from its edit; the newest failed proof is the latest by time, not by id", () => {
  const repo = { [root]: { origin: ORIGIN, local: [[A, T0, "feat: x (#7)"]] } };
  /** @param {object[]} comments */
  const run = (comments) => makeLandingCheck({ projectDir: root, git: fakeGit(repo).git, gh: commentsGh(comments).gh, formOf: () => "hash", repos: () => [root] })("7", state({ at: "build" })); // prettier-ignore
  const edited = { ...proofComment(10, EARLIER, "failed"), updated_at: LATER };
  assert.equal(run([edited]).ready, false);
  assert.equal(run([edited, proofComment(12, EARLIER, "failed")]).ready, false);
  assert.equal(run([proofComment(12, EARLIER, "failed")]).ready, true);
});

test("#340 two repos after a failed proof: the repos of the first run take part; one newer commit is enough and Proof gets both", () => {
  const comments = [proofComment(10, T0, "failed")];
  /** @type {(d: string, a: string[]) => { status: number, out: string }} */
  const gh = (_d, args) => ({ status: 0, out: JSON.stringify(args[0] === "api" ? [comments] : []) }); // prettier-ignore
  /** @param {string} appTime @param {string} siteTime */
  const run = (appTime, siteTime) => {
    const repos = { [APP]: { origin: ORIGIN, local: [[A, appTime, "feat: app (#7)"]] }, [SITE]: { local: [[B, siteTime, "feat: site (#7)"]] } }; // prettier-ignore
    return makeLandingCheck({ projectDir: root, git: fakeGit(repos).git, gh, formOf: () => "hash", codeOf: (d) => `o/${path.basename(d)}`, repos: () => Object.keys(repos) })("7", state({ at: "build" })); // prettier-ignore
  };
  assert.deepEqual(run(LATER, EARLIER), { ready: true, outside: [{ repo: APP, ref: "main", sha: A }, { repo: SITE, ref: "main", sha: B }] }); // prettier-ignore
  assert.equal(run(MID, EARLIER).ready, false);
});

test("#340 the comments are read only once a commit was found; comments that cannot be read move nothing", () => {
  const none = commentsGh([]);
  const empty = makeLandingCheck({ projectDir: root, git: fakeGit({ [root]: { origin: ORIGIN } }).git, gh: none.gh, formOf: () => "hash", repos: () => [root] })("7", state()); // prettier-ignore
  assert.deepEqual([empty.ready, none.asked], [false, []]);
  const failing = commentsGh([], 1);
  const repo = { [root]: { origin: ORIGIN, local: [[A, MID, "feat: x (#7)"]] } };
  const c = makeLandingCheck({ projectDir: root, git: fakeGit(repo).git, gh: failing.gh, formOf: () => "hash", repos: () => [root] })("7", state()); // prettier-ignore
  assert.match(String(Reflect.get(c, "missing")), /comments of acme\/x#7 could not be read; nothing moves/); // prettier-ignore
});

test("#340 the sweep: unreadable comments leave the issue at Build; the next round moves it with code skipped Plan; Contract and Design are left alone", async () => {
  writeFileSync(path.join(root, ".xenomoon", "settings.json"), JSON.stringify({ build: "outside" })); // prettier-ignore
  const repo = { [root]: { origin: ORIGIN, local: [[A, MID, "feat: x (#7)"]] } };
  board([task("t1", { at: "build", plannedAt: T0, design: DESIGNED })]);
  assert.deepEqual((await sweep(repo, { gh: commentsGh([], 1).ghAsync })).sent, []);
  assert.equal(store.readTasks()[0]?.flow?.at, "build");
  assert.equal((await sweep(repo, { gh: commentsGh([]).ghAsync })).sent.length, 1);
  const t = store.readTasks()[0];
  assert.deepEqual([t?.flow?.at, t?.flow?.skippedSteps], ["proof", ["plan"]]);
  assert.ok(t?.title.endsWith(" · code skipped Plan"), t?.title);
  for (const at of ["contract", "design"]) {
    board([task("t1", { at })]);
    const r = await sweep(repo, { gh: commentsGh([]).ghAsync });
    assert.deepEqual([r.asked, store.readTasks()[0]?.flow?.at], [0, at], at);
  }
});

test("both git runners read a large answer (over 1 MiB) the same way", async () => {
  const big = path.join(root, "big.txt");
  writeFileSync(big, "x\n".repeat(1024 * 1024));
  const args = ["diff", "--no-index", "--", "/dev/null", big];
  const sync = realGit(root, args);
  const async_ = await realGitAsync(root, args);
  assert.equal(sync.status, 1);
  assert.ok(sync.out.length > 2 * 1024 * 1024);
  assert.deepEqual(async_, sync);
});
