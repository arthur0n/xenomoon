import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  citesIssue,
  issueRefsIn,
  issueRefForm,
  issuesRepoDiffers,
  renderIssueRef,
  resolveGithubContext,
} from "./github-context.js";
import { findConfig } from "../server/cli/issuekit-lib.js";

const BLOCK = { user: "octo-cat", commitEmail: "dev@example.invalid" };
// Unparseable settings text: only the one holding the word "github" may carry a block, so only it stops.
const CUT_WITH_WORD = '{ "github": { "user": "octo-cat", ';
const CUT_NO_WORD = "{ nope";

/** A temp tree: `files` maps a relative path to JSON (object) or raw text (string).
 * @param {Record<string, unknown>} files @returns {string} real root */
function tree(files) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ghctx-")));
  for (const [rel, body] of Object.entries(files)) {
    const p = path.join(root, rel);
    mkdirSync(path.dirname(p), { recursive: true });
    writeFileSync(p, typeof body === "string" ? body : JSON.stringify(body));
  }
  return root;
}

/** @param {string} root @param {string} [sub] */
const settings = (root, sub = ".") => path.join(root, sub, ".xenomoon", "settings.json");
const deps = { config: findConfig, projectDir: (/** @type {string} */ d) => d };
const WS = {
  ".xenomoon/workspace.json": {
    version: 1,
    repos: [{ name: "acme-api", path: "acme-api", remote: "git@github.com:acme-co/acme-api.git" }],
  },
  "acme-api/src/.keep": "",
};

test("one repo, no block: codeRepo from .issuekit.json, issuesRepo equals it", () => {
  const root = tree({ ".xenomoon/.keep": "", ".issuekit.json": { repo: "acme-co/acme-api" } });
  const ctx = resolveGithubContext(root, { config: findConfig });
  assert.deepEqual(ctx, {
    settingsDir: root,
    codeDir: root,
    codeRepo: "acme-co/acme-api",
    issuesRepo: "acme-co/acme-api",
    github: null,
  });
  assert.equal(issuesRepoDiffers(ctx), false);
});

test("one repo, no file names the repo: remoteRepo answers for codeDir, else null", () => {
  const root = tree({ ".xenomoon/.keep": "" });
  /** @type {string[]} */
  const asked = [];
  const remoteRepo = (/** @type {string} */ d) => (asked.push(d), "acme-co/acme-api");
  const ctx = resolveGithubContext(root, { ...deps, remoteRepo });
  assert.deepEqual(
    [ctx.codeRepo, ctx.issuesRepo, asked],
    ["acme-co/acme-api", "acme-co/acme-api", [root]],
  );
  const none = resolveGithubContext(root, deps);
  assert.deepEqual([none.codeRepo, none.issuesRepo], [null, null]);
});

test("one repo with a block naming issuesRepo: issues go there, code stays", () => {
  const github = { ...BLOCK, issuesRepo: "acme-co/acme-issues" };
  const root = tree({
    ".xenomoon/settings.json": { github },
    ".issuekit.json": { repo: "acme-co/acme-api" },
  });
  const ctx = resolveGithubContext(root, deps);
  assert.deepEqual(ctx, {
    settingsDir: root,
    codeDir: root,
    codeRepo: "acme-co/acme-api",
    issuesRepo: "acme-co/acme-issues",
    github: { ...github, noAgentPush: false },
  });
  assert.equal(issuesRepoDiffers(ctx), true);
});

test("workspace, cwd inside a child: parent settings, child dir, manifest remote beats a parent config", () => {
  const root = tree({
    ...WS,
    ".issuekit.json": { repo: "acme-co/wrong" },
    ".xenomoon/settings.json": { github: BLOCK },
  });
  const ctx = resolveGithubContext(path.join(root, "acme-api", "src"), deps);
  assert.deepEqual(ctx, {
    settingsDir: root,
    codeDir: path.join(root, "acme-api"),
    codeRepo: "acme-co/acme-api",
    issuesRepo: "acme-co/acme-api",
    github: { ...BLOCK, issuesRepo: null, noAgentPush: false },
  });
});

test("workspace child (#279): the repo list beats an old own .issuekit.json; an empty list remote goes to the own file, then the git remote", () => {
  const remoteRepo = () => "acme/alpha-app-origin";
  const own = { "alpha-app/.issuekit.json": { repo: "acme/alpha-own" } };
  /** @param {string} remote @param {Record<string, unknown>} [files] */
  const codeRepo = (remote, files = {}) => {
    const repos = [{ name: "alpha-app", path: "alpha-app", remote }];
    const root = tree({ ".xenomoon/workspace.json": { version: 1, repos }, "alpha-app/.keep": "", ...files }); // prettier-ignore
    return resolveGithubContext(path.join(root, "alpha-app"), { ...deps, remoteRepo }).codeRepo;
  };
  assert.equal(codeRepo("git@github.com:acme/alpha-app.git", own), "acme/alpha-app");
  assert.equal(codeRepo("", own), "acme/alpha-own");
  assert.equal(codeRepo(""), "acme/alpha-app-origin");
});

test("two-child workspace, cwd at the parent: codeDir and codeRepo null; issuesRepo from the block", () => {
  const github = { ...BLOCK, issuesRepo: "acme-co/acme-issues" };
  const web = { name: "acme-web", path: "acme-web", remote: "git@github.com:acme-co/acme-web.git" };
  const two = { version: 1, repos: [...WS[".xenomoon/workspace.json"].repos, web] };
  const TWO = { ...WS, ".xenomoon/workspace.json": two };
  const root = tree({ ...TWO, ".xenomoon/settings.json": { github } });
  const ctx = resolveGithubContext(root, { ...deps, remoteRepo: () => "acme-co/never" });
  assert.deepEqual(
    [ctx.settingsDir, ctx.codeDir, ctx.codeRepo, ctx.issuesRepo],
    [root, null, null, "acme-co/acme-issues"],
  );
  const bare = resolveGithubContext(tree(TWO), deps);
  assert.deepEqual([bare.codeRepo, bare.issuesRepo, bare.github], [null, null, null]);
});

test("one-child workspace, cwd at the parent: codeDir and codeRepo of that child", () => {
  const github = { ...BLOCK, issuesRepo: "acme-co/acme-issues" };
  const root = tree({ ...WS, ".xenomoon/settings.json": { github } });
  const ctx = resolveGithubContext(root, deps);
  assert.deepEqual(
    [ctx.settingsDir, ctx.codeDir, ctx.codeRepo, ctx.issuesRepo],
    [root, path.join(root, "acme-api"), "acme-co/acme-api", "acme-co/acme-issues"],
  );
});

test("a broken github block or an unreadable settings file stops, naming the file", () => {
  const bad = tree({ ".xenomoon/settings.json": { github: { user: "octo-cat" } } });
  assert.throws(() => resolveGithubContext(bad, deps), {
    message: new RegExp(`${settings(bad)}.*commitEmail`),
  });
  const dir = tree({ ".xenomoon/settings.json/.keep": "" });
  assert.throws(() => resolveGithubContext(dir, deps), { message: new RegExp(settings(dir)) });
  const ws = tree({ ...WS, ".xenomoon/settings.json": CUT_WITH_WORD });
  assert.throws(() => resolveGithubContext(path.join(ws, "acme-api"), deps), {
    message: new RegExp(`${settings(ws)}: not valid JSON`),
  });
});

test("an unparseable settings file without the word github reads as no block", () => {
  const ws = tree({ ...WS, ".xenomoon/settings.json": CUT_NO_WORD });
  const ctx = resolveGithubContext(path.join(ws, "acme-api"), deps);
  assert.deepEqual(ctx, {
    settingsDir: ws,
    codeDir: path.join(ws, "acme-api"),
    codeRepo: "acme-co/acme-api",
    issuesRepo: "acme-co/acme-api",
    github: null,
  });
});

test("a broken workspace manifest stops, naming the file", () => {
  const root = tree({ ".xenomoon/workspace.json": { version: 1, repos: [] } });
  const file = path.join(root, ".xenomoon", "workspace.json");
  assert.throws(() => resolveGithubContext(root, deps), {
    message: new RegExp(`${file} is invalid`),
  });
});

test("a broken .issuekit.json stops, naming the file", () => {
  const root = tree({ ".xenomoon/.keep": "", ".issuekit.json": "{ nope" });
  const file = path.join(root, ".issuekit.json");
  assert.throws(() => resolveGithubContext(root, deps), {
    message: new RegExp(`${file} is not valid JSON`),
  });
});

test("issuesRepoDiffers: both known and different, compared case-insensitively", () => {
  const cases = /** @type {[string | null, string | null, boolean][]} */ ([
    ["acme-co/acme-api", "acme-co/acme-issues", true],
    ["Acme-Co/Acme-API", "acme-co/acme-api", false],
    ["acme-co/acme-api", null, false],
    [null, "acme-co/acme-issues", false],
  ]);
  for (const [codeRepo, issuesRepo, want] of cases)
    assert.equal(issuesRepoDiffers({ codeRepo, issuesRepo }), want, `${codeRepo} vs ${issuesRepo}`);
});

const WS2 = {
  ".xenomoon/workspace.json": {
    version: 1,
    repos: [
      { name: "acme-api", path: "acme-api", remote: "git@github.com:acme-co/acme-api.git" },
      { name: "acme-web", path: "acme-web", remote: "git@github.com:acme-co/acme-web.git" },
    ],
  },
  "acme-api/src/.keep": "",
  "acme-web/src/deep/.keep": "",
};
const ONE = { ".xenomoon/.keep": "", ".issuekit.json": { repo: "acme-co/acme-api" } };
/** Each project shape: files, the cwd under the tree, and the code repo it must give. */
const SHAPES = /** @type {[string, Record<string, unknown>, string, string][]} */ ([
  ["one repo", ONE, ".", "acme-co/acme-api"],
  ["workspace, child", WS, "acme-api", "acme-co/acme-api"],
  ["workspace, second child", WS2, "acme-web", "acme-co/acme-web"],
  ["workspace, nested folder", WS2, "acme-web/src/deep", "acme-co/acme-web"],
]);

test("with an issuesRepo block no shape crosses the two repos", () => {
  for (const [shape, files, sub, code] of SHAPES) {
    const root = tree({
      ...files,
      ".xenomoon/settings.json": { github: { ...BLOCK, issuesRepo: "acme-co/acme-issues" } },
    });
    const ctx = resolveGithubContext(path.join(root, sub), deps);
    assert.deepEqual([ctx.codeRepo, ctx.issuesRepo], [code, "acme-co/acme-issues"], shape);
    assert.equal(issuesRepoDiffers(ctx), true, shape);
  }
});

test("a broken input stops and the message names the file; nothing falls back", () => {
  const cases = /** @type {[string, Record<string, unknown>, string, string][]} */ ([
    [
      "block without user",
      { ".xenomoon/settings.json": { github: { commitEmail: BLOCK.commitEmail } } },
      ".",
      "settings.json",
    ],
    ["invalid JSON", { ".xenomoon/settings.json": CUT_WITH_WORD }, ".", "settings.json"],
    [
      "duplicate name",
      {
        ".xenomoon/workspace.json": {
          version: 1,
          repos: [
            { name: "acme-api", path: "a", remote: "r" },
            { name: "acme-api", path: "b", remote: "r" },
          ],
        },
      },
      ".",
      "workspace.json",
    ],
    [
      "path outside parent",
      {
        ".xenomoon/workspace.json": {
          version: 1,
          repos: [{ name: "acme-api", path: "../acme-api", remote: "r" }],
        },
      },
      ".",
      "workspace.json",
    ],
  ]);
  for (const [label, files, sub, file] of cases) {
    const root = tree(files);
    const want = path.join(root, ".xenomoon", file);
    assert.throws(
      () =>
        resolveGithubContext(path.join(root, sub), { ...deps, remoteRepo: () => "acme-co/never" }),
      (e) => e instanceof Error && e.message.includes(want),
      label,
    );
  }
  const root = tree({ ".xenomoon/.keep": "" });
  const boom = path.join(root, ".issuekit.json");
  assert.throws(
    () =>
      resolveGithubContext(root, {
        config: () => {
          throw new Error(`${boom} unreadable`);
        },
      }),
    (e) => e instanceof Error && e.message.includes(boom),
  );
});

test("remoteRepo is not asked when the manifest or the config already names the repo", () => {
  const named = /** @type {[string, Record<string, unknown>, string][]} */ ([
    ["one repo config", ONE, "."],
    ["manifest remote", WS2, "acme-web"],
    [
      "child own config",
      { ...WS2, "acme-web/.issuekit.json": { repo: "acme-co/acme-own" } },
      "acme-web/src",
    ],
  ]);
  for (const [label, files, sub] of named) {
    const root = tree(files);
    let calls = 0;
    const ctx = resolveGithubContext(path.join(root, sub), {
      ...deps,
      remoteRepo: () => (calls++, "acme-co/never"),
    });
    assert.equal(calls, 0, label);
    assert.notEqual(ctx.codeRepo, "acme-co/never", label);
  }
});

test("off switch: no block, or a block without issuesRepo, gives issuesRepo equal to codeRepo", () => {
  for (const [shape, files, sub, code] of SHAPES) {
    const bare = resolveGithubContext(path.join(tree(files), sub), deps);
    assert.equal(bare.github, null, shape);
    assert.deepEqual([bare.codeRepo, bare.issuesRepo], [code, code], shape);
    const root = tree({ ...files, ".xenomoon/settings.json": { github: BLOCK } });
    const ctx = resolveGithubContext(path.join(root, sub), deps);
    assert.deepEqual([ctx.codeRepo, ctx.issuesRepo], [code, code], `${shape} + block`);
    assert.equal(issuesRepoDiffers(ctx), false, shape);
  }
});

test("issueRefForm: words only when issuesRepo is set and not the code repo (or code repo unknown)", () => {
  const gh = (/** @type {string | null} */ issuesRepo) => ({
    ...BLOCK,
    issuesRepo,
    noAgentPush: false,
  });
  const form = (
    /** @type {import("./github-context.js").GithubContext["github"]} */ github,
    /** @type {string | null} */ codeRepo,
  ) => issueRefForm({ codeRepo, github });
  assert.deepEqual(
    [
      form(null, "acme-co/acme-api"),
      form(gh(null), "acme-co/acme-api"),
      form(gh("Acme-Co/ACME-API"), "acme-co/acme-api"),
      form(gh("acme-co/acme-issues"), "acme-co/acme-api"),
      form(gh("acme-co/acme-issues"), null),
    ],
    ["hash", "hash", "hash", "words", "words"],
  );
});

test("renderIssueRef writes what issueRefsIn reads, per form", () => {
  assert.deepEqual(
    [renderIssueRef(56, "hash"), renderIssueRef(56, "words")],
    ["(#56)", "(issue 56)"],
  );
  for (const form of /** @type {const} */ (["hash", "words"]))
    for (const n of [1, 56, 140, 12345])
      assert.deepEqual(issueRefsIn(`x ${renderIssueRef(n, form)}`, form), [String(n)], `${form} ${n}`); // prettier-ignore
  assert.deepEqual(issueRefsIn("(#7)", "words"), []);
  assert.deepEqual(issueRefsIn("(issue 7)", "hash"), []);
});

test("issueRefsIn: no other spacing or case counts", () => {
  for (const s of ["(# 7)", "( #7)", "(#7 )", "(#a)", "#7", "(issue 7)"])
    assert.deepEqual(issueRefsIn(s, "hash"), [], s);
  const words = ["(issue 7 )", "( issue 7)", "(issue\t7)", "(ISSUE 7)", "(Issue 7)", "(issue7)", "(issue  7)", "(issue #7)", "issue 7"]; // prettier-ignore
  for (const s of words) assert.deepEqual(issueRefsIn(s, "words"), [], s);
});

test("issueRefsIn (#234): (#N, slice K) cites N and a list cites every number, in both forms", () => {
  assert.deepEqual(issueRefsIn("fix: x (#234, slice 1)", "hash"), ["234"]);
  assert.deepEqual(issueRefsIn("fix: x (#147, #76)", "hash"), ["147", "76"]);
  assert.deepEqual(issueRefsIn("fix: x (#147,#76) (#76)", "hash"), ["147", "76"]);
  assert.deepEqual(issueRefsIn("fix: x (issue 234, slice 1)", "words"), ["234"]);
  assert.deepEqual(issueRefsIn("fix: x (issue 147, issue 76)", "words"), ["147", "76"]);
});

test("issueRefsIn: a part counts only when exactly #N — PR #9 in a list is not a citation; #23 is not #234", () => {
  assert.deepEqual(issueRefsIn("x (#5, PR #9)", "hash"), ["5"]);
  assert.deepEqual(issueRefsIn("x (PR #9) (see #5)", "hash"), []);
  assert.deepEqual(issueRefsIn("x (issue 5, PR issue 9)", "words"), ["5"]);
  assert.equal(citesIssue("fix: x (#234, slice 1)", "23", "hash"), false);
  assert.equal(citesIssue("fix: x (issue 234)", 23, "words"), false);
  assert.equal(citesIssue("fix: x (#234, slice 1)", "234", "hash"), true);
});
