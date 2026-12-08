// issuekit and a project's `github` settings block (#140): issue verbs target `issuesRepo`, the
// code repo keeps today's order, and a block means no `gh auth switch`. Temp folders and a fake
// gh only; no test reaches gh or the network.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { cliVerb, findConfig, maybeSwitchUser, resolveCodeRepo, resolveRepo, verbRepos } from "./issuekit-lib.js"; // prettier-ignore
import { cmdNew } from "./issuekit-issue.js";
import { asProjectServer, startedOn } from "../core/gh-identity-test-support.js";

after(asProjectServer(undefined)); // puts back this run's marker; each settings write below sets it (#140)

/** @typedef {import("./issuekit-lib.js").RunResult} RunResult */

const BLOCK = { user: "acme-bot", commitEmail: "dev@example.invalid" };
// Unparseable settings text: only the one holding the word "github" may carry a block, so only it stops.
const CUT_WITH_WORD = '{ "github": { "user": "acme-bot", ';
const CUT_NO_WORD = "{ not json";

/** A project folder: `.issuekit.json` names the code repo; `settings` (raw text or an object)
 * is written to `.xenomoon/settings.json` when given.
 * @param {unknown} [settings] @param {Record<string, string>} [kit] */
function project(settings, kit = { repo: "acme-co/acme-api", ghUser: "acme-human" }) {
  const dir = mkdtempSync(path.join(tmpdir(), "ik-issues-repo-"));
  mkdirSync(path.join(dir, ".xenomoon"));
  writeFileSync(path.join(dir, ".issuekit.json"), JSON.stringify(kit));
  if (settings !== undefined)
    writeFileSync(
      path.join(dir, ".xenomoon", "settings.json"),
      typeof settings === "string" ? settings : JSON.stringify(settings),
    );
  startedOn(path.join(dir, ".xenomoon", "settings.json")); // the server as started on it (#140)
  return dir;
}

/** A fake gh logging every call; `search` finds `dupIn`'s issue only when -R names that repo.
 * @param {string} [dupIn] */
function fakeGh(dupIn) {
  /** @type {string[][]} */
  const calls = [];
  /** @param {string[]} args @returns {RunResult} */
  const gh = (args) => {
    calls.push(args);
    if (args[0] === "search") {
      const hit = args[args.indexOf("-R") + 1] === dupIn;
      const dups = hit ? [{ number: 4, title: "Stats page blank", url: "u" }] : [];
      return { status: 0, out: JSON.stringify(dups), err: "" };
    }
    if (args[1] === "create") return { status: 0, out: "created-url", err: "" };
    return { status: 0, out: "", err: "" };
  };
  return { gh, calls };
}

test("issuesRepo set: resolveRepo gives the issues repo, resolveCodeRepo the code repo, --repo wins both", () => {
  const dir = project({ github: { ...BLOCK, issuesRepo: "acme-co/acme-issues" } });
  assert.equal(resolveRepo({}, dir), "acme-co/acme-issues");
  assert.equal(resolveCodeRepo({}, dir), "acme-co/acme-api");
  assert.equal(resolveRepo({ repo: "acme-co/explicit" }, dir), "acme-co/explicit");
});

test("--repo per verb (flagRepos): code verbs take only the code repo, issue verbs move only the issues repo, one repo as before", () => {
  const two = project({ github: { ...BLOCK, issuesRepo: "acme-co/acme-issues" } });
  const one = project({ github: { ...BLOCK, issuesRepo: "ACME-co/acme-api" } });
  const [API, ISS, OTHER] = ["acme-co/acme-api", "acme-co/acme-issues", "acme-co/acme-other"];
  const code = ["commit", "pr", "pr merge", "pr update", "pr retarget", "branch", "branch sync", "branch contained", "push-check", "promote", "deploy-check", "cleanup", "worktree"]; // prettier-ignore
  for (const verb of code) {
    assert.deepEqual(verbRepos({ repo: "ACME-co/acme-api" }, two, verb), { code: API, issues: ISS, form: "words" }, verb); // prettier-ignore
    for (const x of [ISS, OTHER]) {
      const refusal = `this project keeps issues in ${ISS} and code in ${API}; --repo cannot move a ${verb}; drop the flag.`; // prettier-ignore
      assert.throws(() => verbRepos({ repo: x }, two, verb), { message: refusal }, `${verb} ${x}`);
    }
    for (const x of [API, ISS, OTHER]) assert.deepEqual(verbRepos({ repo: x }, one, verb), { code: x, issues: x, form: "hash" }); // prettier-ignore
  }
  for (const verb of ["new", "show", "search", "attempt", "resolve", "record", "labels-init", "init"]) // prettier-ignore
    for (const x of [API, ISS, OTHER])
      assert.deepEqual(verbRepos({ repo: x }, two, verb), { code: API, issues: x, form: "words" }, `${verb} ${x}`); // prettier-ignore
  // resolveCodeRepo judges the verb typed on the command line.
  assert.deepEqual([cliVerb(["pr", "7"]), cliVerb(["pr", "merge", "7"]), cliVerb(["branch", "sync", "x"]), cliVerb([])], ["pr", "pr merge", "branch sync", ""]); // prettier-ignore
  assert.equal(resolveCodeRepo({ repo: ISS }, two), API);
  assert.equal(resolveCodeRepo({ repo: OTHER }, one), OTHER);
});

test("no issuesRepo (no settings, no block, a block without it): both resolve to the code repo", () => {
  for (const s of [undefined, { other: 1 }, { github: BLOCK }]) {
    const dir = project(s);
    assert.equal(resolveRepo({}, dir), "acme-co/acme-api");
    assert.equal(resolveCodeRepo({}, dir), "acme-co/acme-api");
  }
});

test("a broken block or an unreadable settings file stops resolveRepo and the switch, naming the file", () => {
  for (const s of [CUT_WITH_WORD, { github: { ...BLOCK, issuesRepo: "not a repo" } }]) {
    const dir = project(s);
    const file = /\.xenomoon[/\\]settings\.json/;
    assert.throws(() => resolveRepo({}, dir), file);
    const fake = fakeGh();
    assert.throws(() => {
      maybeSwitchUser({}, { config: findConfig(dir), gh: fake.gh, cwd: dir });
    }, file);
    assert.deepEqual(fake.calls, [], "no account switched and nothing read");
  }
});

test("an unparseable settings file without the word github is no block: the code repo and today's switch", () => {
  const dir = project(CUT_NO_WORD);
  assert.equal(resolveRepo({}, dir), "acme-co/acme-api");
  assert.equal(resolveCodeRepo({}, dir), "acme-co/acme-api");
  const fake = fakeGh();
  maybeSwitchUser({}, { config: findConfig(dir), gh: fake.gh, cwd: dir });
  assert.deepEqual(fake.calls, [["auth", "switch", "--user", "acme-human"]]);
});

test("two-child workspace parent with a pinned config: the issues repo when set, else today's refusal", () => {
  /** @param {unknown} [settings] */
  const ws = (settings) => {
    const root = project(settings, { repo: "acme-co/acme-pinned" });
    const remote = "git@github.com:acme-co/acme-api.git";
    const web = {
      name: "acme-web",
      path: "acme-web",
      remote: "git@github.com:acme-co/acme-web.git",
    };
    const manifest = { version: 1, repos: [{ name: "acme-api", path: "acme-api", remote }, web] };
    writeFileSync(path.join(root, ".xenomoon", "workspace.json"), JSON.stringify(manifest));
    mkdirSync(path.join(root, "acme-api"));
    return root;
  };
  const issues = { github: { ...BLOCK, issuesRepo: "acme-co/acme-issues" } };
  assert.equal(resolveRepo({}, ws(issues)), "acme-co/acme-issues");
  assert.throws(() => resolveCodeRepo({}, ws(issues)), /workspace parent/);
  assert.throws(
    () => resolveRepo({}, ws()),
    /workspace parent .* cd into one of \[acme-api, acme-web\]/,
  );
});

test("a broken workspace manifest fails with today's text: the path as given, not its real path", () => {
  const root = project();
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), "{ not json");
  const want = `workspace manifest ${path.join(root, ".xenomoon", "workspace.json")} is not valid JSON`;
  assert.throws(() => resolveRepo({}, root), { message: want });
});

test("a github block means no gh auth switch, over .issuekit.json ghUser; no block switches as today", () => {
  const withBlock = project({ github: BLOCK });
  const a = fakeGh();
  maybeSwitchUser({}, { config: findConfig(withBlock), gh: a.gh, cwd: withBlock });
  maybeSwitchUser({}, { mutating: false, config: findConfig(withBlock), gh: a.gh });
  assert.deepEqual(a.calls, []);
  const plain = project();
  const b = fakeGh();
  maybeSwitchUser({}, { config: findConfig(plain), gh: b.gh, cwd: plain });
  assert.deepEqual(b.calls, [["auth", "switch", "--user", "acme-human"]]);
});

test("issuekit new in a two-repo project: search and create carry -R the issues repo; a code-repo twin is no duplicate", () => {
  const cwd = project({ github: { ...BLOCK, issuesRepo: "acme-co/acme-issues" } });
  const fake = fakeGh("acme-co/acme-api");
  /** @type {string[]} */
  const lines = [];
  /** @type {number | null} */
  let code = null;
  const deps = {
    gh: fake.gh,
    cwd,
    log: (/** @type {string} */ l) => lines.push(l),
    readInput: () => JSON.stringify({ whatHappened: "blank", steps: ["open Stats"] }),
    exit: (/** @type {number} */ c) => {
      code = c;
    },
  };
  cmdNew([], { title: "Stats page blank", "from-file": "-" }, deps);
  const [search, create, ...rest] = fake.calls;
  assert.deepEqual(rest, [], "no gh auth switch, nothing else");
  assert.deepEqual(search?.slice(0, 5), ["search", "issues", "Stats page blank", "-R", "acme-co/acme-issues"]); // prettier-ignore
  assert.deepEqual(create?.slice(0, 4), ["issue", "create", "-R", "acme-co/acme-issues"]);
  assert.equal(code, null);
  assert.deepEqual(lines, ["created: created-url"]);
});

test("issuekit new in a two-repo project: a same-title issue in the issues repo is a duplicate", () => {
  const cwd = project({ github: { ...BLOCK, issuesRepo: "acme-co/acme-issues" } });
  const fake = fakeGh("acme-co/acme-issues");
  /** @type {number | null} */
  let code = null;
  const deps = {
    gh: fake.gh,
    cwd,
    log: () => {},
    readInput: () => JSON.stringify({ whatHappened: "blank", steps: ["open Stats"] }),
    exit: (/** @type {number} */ c) => {
      code = c;
    },
  };
  cmdNew([], { title: "Stats page blank", "from-file": "-" }, deps);
  assert.equal(code, 2);
  assert.equal(fake.calls.filter((c) => c[1] === "create").length, 0);
});
