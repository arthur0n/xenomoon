// The Publish → Waiting for the proof check (#131): publishReady over facts, and
// gatherPublishFacts with gh, git, the way and the config injected. No network, no disk.
import { test } from "node:test";
import assert from "node:assert/strict";
import { droppedOf, publishReady, publishVerdict, gatherPublishFacts, CHECK_DEADLINE_MS } from "./publish-check.js"; // prettier-ignore

const DEV_MERGE = "d".repeat(40);
const MAIN_MERGE = "m".repeat(40);
const HEAD = "h".repeat(40);
const URL = "https://x/runs/1";

/** @typedef {import("./publish-check.js").PublishFacts} PublishFacts */
/** @typedef {import("../../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */

/** @type {Record<string, WaysOfWorking>} */
const WAYS = {
  main: { way: "pr-into-main", main: "main", goLive: "ci" },
  dev: { way: "pr-into-develop", main: "main", develop: "develop", goLive: "ci" },
  push: { way: "push-to-main", main: "main", goLive: "ci" },
};

/** @param {Partial<PublishFacts>} over @returns {PublishFacts} */
const facts = (over) => ({
  issue: "131",
  errors: [],
  howFar: "merged",
  ways: WAYS.main ?? null,
  pr: {
    number: 7,
    merged: true,
    mergeCommit: MAIN_MERGE,
    headRefName: "fix/131",
    headRefOid: HEAD,
  },
  promotion: null,
  mainCommit: null,
  deployWorkflow: "deploy.yml",
  run: null,
  branchLeft: false,
  worktrees: [],
  ...over,
});

/** @param {PublishFacts} f */
const missing = (f) => {
  const r = publishReady(f);
  return r.ready ? "" : r.missing;
};

test("publishReady: pull request opened needs a PR citing #N, merged or not", () => {
  const open = {
    number: 7,
    merged: false,
    mergeCommit: "",
    headRefName: "fix/131",
    headRefOid: HEAD,
  };
  assert.deepEqual(publishReady(facts({ howFar: "pr", pr: open })), { ready: true });
  assert.equal(missing(facts({ howFar: "pr", pr: null })), "no pull request cites #131");
});

test("publishReady: merged refuses an open PR, and a branch or worktree left, all in one line", () => {
  const open = {
    number: 7,
    merged: false,
    mergeCommit: "",
    headRefName: "fix/131",
    headRefOid: HEAD,
  };
  assert.equal(missing(facts({ pr: open })), "the pull request #7 is not merged");
  assert.equal(
    missing(facts({ branchLeft: true, worktrees: ["/w/xm-131"] })),
    "branch fix/131 is still there — run issuekit cleanup --apply; worktree /w/xm-131 is still there",
  );
  assert.deepEqual(publishReady(facts({})), { ready: true });
});

test("publishReady: pr-into-develop + merged is ready with its branch and worktree kept", () => {
  const f = facts({ ways: WAYS.dev ?? null, branchLeft: true, worktrees: ["/w/xm-131"] });
  assert.deepEqual(publishReady(f), { ready: true });
});

test("publishReady: go live on main names a running, a red and a missing deploy run", () => {
  const live = { howFar: /** @type {const} */ ("live") };
  assert.equal(
    missing(facts({ ...live, run: { state: "waiting", url: URL } })),
    `the deploy run of mmmmmmm is still running: ${URL} — watch it until it ends, then ask for the move again`,
  );
  assert.equal(
    missing(
      facts({
        ...live,
        run: { state: "failed", url: URL, sha: MAIN_MERGE, failedJob: "deploy / Push" },
      }),
    ),
    `the deploy run of mmmmmmm failed at deploy / Push: ${URL}`,
  );
  assert.equal(
    missing(facts({ ...live, run: { state: "waiting" } })),
    "no deploy run for mmmmmmm yet",
  );
  assert.deepEqual(
    publishReady(facts({ ...live, run: { state: "deployed", url: URL, sha: MAIN_MERGE } })),
    {
      ready: true,
    },
  );
});

test("publishReady: go live with goLive none needs no run; with ci and no workflow it says so", () => {
  const none = {
    way: /** @type {const} */ ("pr-into-main"),
    main: "main",
    goLive: /** @type {const} */ ("none"),
  };
  assert.deepEqual(publishReady(facts({ howFar: "live", ways: none })), { ready: true });
  assert.equal(
    missing(facts({ howFar: "live", deployWorkflow: "" })),
    "no workflow deploys on push to main — set deployWorkflow in .issuekit.json",
  );
});

test("publishReady: go live on develop needs the develop → main PR, its green run, and no leftovers", () => {
  const dev = { howFar: /** @type {const} */ ("live"), ways: WAYS.dev ?? null };
  const pr = {
    number: 7,
    merged: true,
    mergeCommit: DEV_MERGE,
    headRefName: "fix/131",
    headRefOid: HEAD,
  };
  assert.equal(
    missing(facts({ ...dev, pr })),
    "no develop → main pull request containing ddddddd is merged",
  );
  const promoted = { ...dev, pr, promotion: { number: 9, mergeCommit: MAIN_MERGE } };
  assert.equal(
    missing(facts({ ...promoted, run: { state: "waiting" } })),
    "no deploy run for mmmmmmm yet",
  );
  assert.equal(
    missing(
      facts({
        ...promoted,
        branchLeft: true,
        run: { state: "deployed", url: URL, sha: MAIN_MERGE },
      }),
    ),
    "branch fix/131 is still there — run issuekit cleanup --apply",
  );
});

test("publishReady: push-to-main needs a commit on main citing (#N); go live also its run", () => {
  const push = { ways: WAYS.push ?? null, pr: null };
  assert.equal(missing(facts({ ...push, howFar: "live" })), "no commit on main cites (#131)");
  const landed = { ...push, howFar: /** @type {const} */ ("live"), mainCommit: MAIN_MERGE };
  assert.equal(
    missing(facts({ ...landed, run: { state: "waiting" } })),
    "no deploy run for mmmmmmm yet",
  );
  assert.deepEqual(
    publishReady(facts({ ...landed, run: { state: "deployed", url: URL, sha: MAIN_MERGE } })),
    {
      ready: true,
    },
  );
});

test("publishReady: How far missing or unreadable, a missing way, or a read error refuse", () => {
  for (const howFar of /** @type {const} */ (["none", "unclear"]))
    assert.equal(missing(facts({ howFar })), "How far is missing or unreadable");
  assert.match(missing(facts({ ways: null })), /^cannot read the way of working/);
  assert.equal(
    missing(facts({ errors: ["cannot read issue #131: down"] })),
    "cannot read issue #131: down",
  );
});

// ── gatherPublishFacts ───────────────────────────────────────────────────────

/** @param {{ body?: string, prs?: object[], promos?: object[], compare?: Record<string, string>,
 *   commits?: object[], runs?: object[], jobs?: object[], fail?: RegExp }} o @param {string[][]} [calls] */
const fakeGh =
  (o, calls = []) =>
  (/** @type {string[]} */ args) => {
    calls.push(args);
    const a = args.join(" ");
    if (o.fail?.test(a)) throw new Error("gh: HTTP 502");
    /** @type {[RegExp, () => unknown][]} */
    const routes = [
      [/^issue view/, () => ({ body: o.body ?? "How far: go live" })],
      [/^pr list .*--state all/, () => o.prs ?? []],
      [/^pr list/, () => o.promos ?? []],
      [/\/commits\?/, () => o.commits ?? []],
      [/^api \S+\/actions\/workflows\//, () => o.runs ?? []],
      [/^run view/, () => ({ jobs: o.jobs ?? [{ name: "deploy", conclusion: "success" }] })],
    ];
    if (a.includes("/compare/")) return o.compare?.[args[1] ?? ""] ?? "diverged";
    if (/^api repos\/\S+\/commits\/[^?\s]+ --jq/.test(a)) return "2026-12-01T00:00:00Z"; // the landing's date
    const hit = routes.find(([re]) => re.test(a));
    if (!hit) throw new Error(`unexpected gh ${a}`);
    return JSON.stringify(hit[1]());
  };

/** `inside`: the branch has no commit outside the merged head; `dirty`: git status of its worktree.
 * @param {{ branch?: string, worktrees?: string, fail?: boolean, inside?: boolean, dirty?: string }} o */
const fakeGit = (o) => (/** @type {string[]} */ args) => {
  if (o.fail) throw new Error("git timed out after 20000 ms and was stopped");
  if (args[0] === "merge-base") {
    assert.deepEqual(args.slice(1), ["--is-ancestor", "refs/heads/fix/131", HEAD]);
    if (!o.inside) throw new Error("exit 1");
    return "";
  }
  if (args[0] === "-C") return o.dirty ?? "";
  return args[0] === "branch"
    ? (o.branch ?? "")
    : (o.worktrees ?? "worktree /p\nHEAD x\nbranch refs/heads/main\n");
};

/** @param {Partial<Record<string, unknown>>} over */
const pr = (over) => ({
  number: 7,
  title: "fix: publish check (#131)",
  body: "",
  state: "MERGED",
  baseRefName: "main",
  headRefName: "fix/131",
  headRefOid: HEAD,
  mergeCommit: { oid: MAIN_MERGE },
  ...over,
});

/** @param {string} sha */
const greenRun = (sha) => ({
  databaseId: 1,
  headSha: sha,
  status: "completed",
  conclusion: "success",
  createdAt: "2026-12-07T10:00:00Z",
  url: URL,
});

/** @param {WaysOfWorking | undefined} ways @param {Parameters<typeof fakeGh>[0]} gh
 * @param {Parameters<typeof fakeGit>[0]} [git] @param {string[][]} [calls] */
const deps = (ways, gh, git = {}, calls = []) => ({
  gh: fakeGh(gh, calls),
  git: fakeGit(git),
  ways: () => ways ?? null,
  repo: () => "o/r",
  config: () => ({ deployWorkflow: "deploy.yml" }),
});

test("gather: pr-into-main go live judges the PR's merge commit by the shared deploy verdict → ready", () => {
  /** @type {string[][]} */ const calls = [];
  const d = deps(WAYS.main, { prs: [pr({})], runs: [greenRun(MAIN_MERGE)] }, {}, calls);
  const f = gatherPublishFacts(131, "/p", d);
  assert.deepEqual(publishReady(f), { ready: true });
  const runList = String(calls.find((c) => String(c[1]).includes("/actions/workflows/"))?.[1]);
  assert.ok(runList.startsWith("repos/o/r/actions/workflows/deploy.yml/runs?"), runList);
  assert.equal(new URLSearchParams(runList.split("?")[1]).get("branch"), "main");
  assert.ok(
    calls.some((c) => c.join(" ") === "run view 1 -R o/r --json jobs"),
    "the run's jobs are read",
  );
});

test("gather (#201): a deploy of a later commit that contains the landing counts; a green run with its deploy job skipped does not", () => {
  const LATER = "e".repeat(40);
  const compare = { [`repos/o/r/compare/${MAIN_MERGE}...${LATER}`]: "ahead" };
  const later = deps(WAYS.main, { prs: [pr({})], compare, runs: [greenRun(LATER)] });
  assert.deepEqual(publishReady(gatherPublishFacts(131, "/p", later)), { ready: true });
  const skipped = deps(WAYS.main, { prs: [pr({})], runs: [greenRun(MAIN_MERGE)], jobs: [{ name: "deploy", conclusion: "skipped" }] }); // prettier-ignore
  assert.equal(missing(gatherPublishFacts(131, "/p", skipped)), "no deploy run for mmmmmmm yet");
});

test("gather: only a PR into the target that cites #N counts (Refs #N or (#N)), merged first", () => {
  const prs = [
    pr({ title: "fix (#1310)", number: 1 }),
    pr({ baseRefName: "develop", number: 2 }),
    pr({ title: "x", body: "Refs #131", state: "OPEN", number: 3, mergeCommit: null }),
    pr({ title: "y", body: "refs #12, #131", number: 4 }),
  ];
  const f = gatherPublishFacts("#131", "/p", deps(WAYS.main, { body: "How far: merged", prs }));
  assert.equal(f.pr?.number, 4);
  const none = gatherPublishFacts(
    131,
    "/p",
    deps(WAYS.main, { body: "How far: merged", prs: prs.slice(0, 2) }),
  );
  assert.equal(missing(none), "no pull request cites #131");
});

test("gather: a merged PR with its branch and worktree left is refused, naming both", () => {
  const git = {
    branch: "  fix/131",
    worktrees:
      "worktree /p\nbranch refs/heads/main\n\nworktree /w/xm-131\nHEAD y\nbranch refs/heads/fix/131\n",
  };
  const f = gatherPublishFacts(
    131,
    "/p",
    deps(WAYS.main, { body: "How far: merged", prs: [pr({})] }, git),
  );
  assert.equal(
    missing(f),
    "branch fix/131 is still there — run issuekit cleanup --apply; worktree /w/xm-131 is still there",
  );
});

test("gather (#320): a left branch and worktree with nothing outside the merged head hold up nothing; a changed file does", () => {
  const left = { branch: "  fix/131", worktrees: "worktree /p\nbranch refs/heads/main\n\nworktree /w/xm-131\nHEAD y\nbranch refs/heads/fix/131\n", inside: true }; // prettier-ignore
  const read = (/** @type {Parameters<typeof fakeGit>[0]} */ git) => gatherPublishFacts(131, "/p", deps(WAYS.main, { body: "How far: merged", prs: [pr({})] }, git)); // prettier-ignore
  assert.deepEqual(publishReady(read(left)), { ready: true });
  // What it let pass goes with the move, for the task's note.
  const dropped = "worktree /w/xm-131; local branch fix/131";
  assert.deepEqual(publishVerdict(read(left)), { ready: true, landing: "merged", dropped });
  const two = { ...read(left), repos: [{ child: "api", facts: read(left) }, { child: "web", facts: read({}) }] }; // prettier-ignore
  assert.equal(
    droppedOf(/** @type {any} */ (two)),
    "api · worktree /w/xm-131; local branch fix/131",
  );
  assert.equal(missing(read({ ...left, dirty: "?? new.txt" })), "worktree /w/xm-131 is still there"); // prettier-ignore
});

test("gather: develop + merged keeps branch and worktree, notes it, and is ready", () => {
  const git = { branch: "fix/131", worktrees: "worktree /w/xm-131\nbranch refs/heads/fix/131\n" };
  const prs = [pr({ baseRefName: "develop", mergeCommit: { oid: DEV_MERGE } })];
  const f = gatherPublishFacts(131, "/p", deps(WAYS.dev, { body: "How far: merged", prs }, git));
  assert.equal(f.note, "kept until it reaches main");
  assert.deepEqual(publishReady(f), { ready: true });
});

test("gather: develop go live finds the promotion PR by containment (squash too); its merge commit is the landing", () => {
  const prs = [pr({ baseRefName: "develop", mergeCommit: { oid: DEV_MERGE } })];
  const promos = [
    { number: 8, headRefOid: "o".repeat(40), mergeCommit: { oid: "s".repeat(40) } },
    { number: 9, headRefOid: HEAD, mergeCommit: { oid: MAIN_MERGE } },
  ];
  const compare = { [`repos/o/r/compare/${DEV_MERGE}...${HEAD}`]: "ahead" };
  const g = { prs, promos, compare, runs: [greenRun(MAIN_MERGE)] };
  const f = gatherPublishFacts(131, "/p", deps(WAYS.dev, g));
  assert.deepEqual(f.promotion, { number: 9, mergeCommit: MAIN_MERGE });
  assert.deepEqual(publishReady(f), { ready: true });
  const notYet = gatherPublishFacts(131, "/p", deps(WAYS.dev, { ...g, compare: {} }));
  assert.equal(missing(notYet), "no develop → main pull request containing ddddddd is merged");
});

test("gather: push-to-main takes the newest main commit whose SUBJECT cites (#N)", () => {
  const commits = [
    { sha: "1".repeat(40), commit: { message: "docs: x\n\nsee (#131)" } },
    { sha: MAIN_MERGE, commit: { message: "flow: y (#131)" } },
    { sha: "2".repeat(40), commit: { message: "flow: older (#131)" } },
  ];
  const f = gatherPublishFacts(
    131,
    "/p",
    deps(WAYS.push, { commits, runs: [greenRun(MAIN_MERGE)] }),
  );
  assert.equal(f.mainCommit, MAIN_MERGE);
  assert.deepEqual(publishReady(f), { ready: true });
});

test("gather: fails closed — a gh, git, way or config read that throws refuses with its reason", () => {
  const prs = [pr({})];
  const issue = gatherPublishFacts(131, "/p", deps(WAYS.main, { prs, fail: /^issue view/ }));
  assert.equal(missing(issue), "cannot read issue #131: gh: HTTP 502");
  const git = gatherPublishFacts(
    131,
    "/p",
    deps(WAYS.main, { prs, body: "How far: merged" }, { fail: true }),
  );
  assert.equal(
    missing(git),
    "cannot read the local branch and worktrees of fix/131: git timed out after 20000 ms and was stopped",
  );
  const run = gatherPublishFacts(
    131,
    "/p",
    deps(WAYS.main, { prs, fail: /\/actions\/workflows\// }),
  );
  assert.match(missing(run), /^cannot read the deploy of mmmmmmm: .*HTTP 502/);
  const way = gatherPublishFacts(131, "/p", {
    ...deps(WAYS.main, { prs }),
    ways: () => {
      throw new Error("EACCES");
    },
  });
  assert.equal(missing(way), "cannot read the way of working: EACCES");
  const cfg = gatherPublishFacts(131, "/p", {
    ...deps(WAYS.main, { prs }),
    config: () => {
      throw new Error("bad json");
    },
  });
  assert.equal(missing(cfg), "cannot read the deploy workflow: bad json");
});

test("gather: the NEWEST PR citing #N decides — an open fix PR after a merged one refuses", () => {
  const merged10 = pr({ number: 10 });
  const open11 = pr({ number: 11, state: "OPEN", mergeCommit: null, headRefName: "fix/131-b" });
  const g = { body: "How far: merged", prs: [open11, merged10] };
  const f = gatherPublishFacts(131, "/p", deps(WAYS.main, g));
  assert.equal(missing(f), "the pull request #11 is not merged");
});

test("gather: a newer PR closed without a merge is ignored; the merged one decides", () => {
  const closed12 = pr({ number: 12, state: "CLOSED", mergeCommit: null });
  const g = { body: "How far: merged", prs: [pr({ number: 10 }), closed12] };
  const f = gatherPublishFacts(131, "/p", deps(WAYS.main, g));
  assert.equal(f.pr?.number, 10);
  assert.deepEqual(publishReady(f), { ready: true });
});

test("gather: the merged promotion is the oldest that contains the develop merge, read newest first", () => {
  /** @type {string[][]} */ const calls = [];
  const prs = [pr({ baseRefName: "develop", mergeCommit: { oid: DEV_MERGE } })];
  const promos = [
    { number: 8, headRefOid: "o".repeat(40), mergeCommit: { oid: "s".repeat(40) } },
    { number: 9, headRefOid: HEAD, mergeCommit: { oid: MAIN_MERGE } },
  ];
  const compare = {
    [`repos/o/r/compare/${DEV_MERGE}...${HEAD}`]: "ahead",
    [`repos/o/r/compare/${DEV_MERGE}...${"o".repeat(40)}`]: "ahead",
  };
  const g = { prs, promos, compare, runs: [greenRun("s".repeat(40))] };
  const f = gatherPublishFacts(131, "/p", deps(WAYS.dev, g, {}, calls));
  assert.deepEqual(f.promotion, { number: 8, mergeCommit: "s".repeat(40) });
  const promotionReads = calls.filter((c) => (c[1] ?? "").includes(`/compare/${DEV_MERGE}...`));
  assert.equal(
    promotionReads.length,
    2,
    "both promotions contain it: the walk reads on to the oldest",
  );
});

/** @param {number} n @param {string} msg */
const commitsOf = (n, msg) =>
  Array.from({ length: n }, (_, i) => ({
    sha: String(i).padStart(40, "0"),
    commit: { message: msg },
  }));

test("gather: push-to-main pages through main until a subject cites (#N) — found on page 2", () => {
  /** @type {string[]} */ const pages = [];
  const gh = (/** @type {string[]} */ args) => {
    const a = args.join(" ");
    if (a.startsWith("issue view")) return JSON.stringify({ body: "How far: merged" });
    pages.push(a);
    if (a.endsWith("&page=1")) return JSON.stringify(commitsOf(100, "chore: other"));
    return JSON.stringify([{ sha: MAIN_MERGE, commit: { message: "flow: y (#131)" } }]);
  };
  const f = gatherPublishFacts(131, "/p", { ...deps(WAYS.push, {}), gh });
  assert.equal(f.mainCommit, MAIN_MERGE);
  assert.equal(pages.length, 2);
  assert.deepEqual(publishReady(f), { ready: true });
});

test("gather: one deadline for all reads — each read gets min(its timeout, time left); none starts after it", () => {
  let t = 0;
  /** @type {number[]} */ const starts = [];
  /** @type {number[]} */ const slices = [];
  const gh = (/** @type {string[]} */ args, /** @type {() => number} */ slice) => {
    starts.push(t);
    slices.push(slice());
    t += 12_000;
    if (args[0] === "issue") return JSON.stringify({ body: "How far: merged" });
    return JSON.stringify(commitsOf(100, "chore: other"));
  };
  const f = gatherPublishFacts(131, "/p", { ...deps(WAYS.push, {}), gh, now: () => t });
  assert.equal(
    missing(f),
    `cannot read the commits on main: GitHub did not answer within ${CHECK_DEADLINE_MS / 1000} s — ask for the move again`,
  );
  assert.deepEqual(starts, [0, 12_000, 24_000]);
  assert.deepEqual(slices, [20_000, 18_000, 6_000]);
});

test("gather: a read stopped at the deadline says GitHub did not answer, not its own timeout", () => {
  let t = 0;
  const gh = (/** @type {string[]} */ args) => {
    if (args[0] === "issue") return JSON.stringify({ body: "How far: merged" });
    t = CHECK_DEADLINE_MS;
    throw new Error("gh timed out after 20000 ms and was stopped");
  };
  const f = gatherPublishFacts(131, "/p", { ...deps(WAYS.main, {}), gh, now: () => t });
  assert.equal(
    missing(f),
    `cannot read the pull requests citing #131: GitHub did not answer within ${CHECK_DEADLINE_MS / 1000} s — ask for the move again`,
  );
});

/** `n` rows into main that do not cite #131, numbered from `from` down.
 * @param {number} n @param {number} from */
const otherPrs = (n, from) =>
  Array.from({ length: n }, (_, i) => pr({ number: from - i, title: "chore: other", body: "" }));

/** A gh whose citing search answers `answer(limit, args)`; the issue says How far: merged.
 * @param {(limit: number, a: string) => object[]} answer @param {number[]} limits */
const searchGh = (answer, limits) => (/** @type {string[]} */ args) => {
  const a = args.join(" ");
  if (args[0] === "issue") return JSON.stringify({ body: "How far: merged" });
  const limit = Number(args[args.indexOf("--limit") + 1]);
  limits.push(limit);
  return JSON.stringify(answer(limit, a));
};

test("gather: over 50 matches, the newest-first search into the target decides — the open #11, not an older merged #10", () => {
  /** @type {number[]} */ const limits = [];
  const open11 = pr({ number: 11, state: "OPEN", mergeCommit: null, headRefName: "fix/131-b" });
  const gh = searchGh((limit, a) => {
    const ordered = a.includes("--base main") && a.includes(" sort:created-desc");
    // gh's default order (or no --base): page 1 holds the merged #10 and other PRs, not #11.
    return ordered
      ? [open11, pr({ number: 10 }), ...otherPrs(limit - 2, 9)]
      : [pr({ number: 10 }), ...otherPrs(limit - 1, 300)];
  }, limits);
  const f = gatherPublishFacts(131, "/p", { ...deps(WAYS.main, {}), gh });
  assert.equal(missing(f), "the pull request #11 is not merged");
  assert.deepEqual(limits, [50]);
});

test("gather: a full listing with no citing PR asks for more until one cites or the results end", () => {
  /** @type {number[]} */ const limits = [];
  const open11 = pr({ number: 11, state: "OPEN", mergeCommit: null, headRefName: "fix/131-b" });
  const gh = searchGh(
    (limit) => (limit === 50 ? otherPrs(50, 500) : [...otherPrs(120, 500), open11]),
    limits,
  );
  const f = gatherPublishFacts(131, "/p", { ...deps(WAYS.main, {}), gh });
  assert.equal(missing(f), "the pull request #11 is not merged");
  assert.deepEqual(limits, [50, 200]);
  /** @type {number[]} */ const ended = [];
  const none = gatherPublishFacts(131, "/p", {
    ...deps(WAYS.main, {}),
    gh: searchGh((limit) => (limit === 50 ? otherPrs(50, 500) : otherPrs(80, 500)), ended),
  });
  assert.equal(missing(none), "no pull request cites #131");
  assert.deepEqual(ended, [50, 200]);
  const full = gatherPublishFacts(131, "/p", {
    ...deps(WAYS.main, {}),
    gh: searchGh((limit) => otherPrs(limit, 5000), []),
  });
  assert.equal(
    missing(full),
    "cannot read the pull requests citing #131: more than 1000 pull requests match #131 and none cites it",
  );
});

test("gather: the deadline reached while the citing search pages refuses — never ready on a partial list", () => {
  let t = 0;
  /** @type {number[]} */ const limits = [];
  const inner = searchGh((limit) => otherPrs(limit, 5000), limits);
  const gh = (/** @type {string[]} */ args) => {
    t += 12_000;
    return inner(args);
  };
  const f = gatherPublishFacts(131, "/p", { ...deps(WAYS.main, {}), gh, now: () => t });
  assert.equal(
    missing(f),
    `cannot read the pull requests citing #131: GitHub did not answer within ${CHECK_DEADLINE_MS / 1000} s — ask for the move again`,
  );
  assert.deepEqual(limits, [50, 200]);
});
