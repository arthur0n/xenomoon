// The workspace manifest (#36): what a valid one looks like, what is refused, and that a bad file
// is LOUD rather than read as "not a workspace". Temp dirs only, fake names only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  validateManifest,
  loadWorkspace,
  findWorkspace,
  repoFor,
  ownerBoardDir,
  githubSlug,
  noRepoFound,
  projectRepos,
  WORKSPACE_FILE,
} from "./workspace.js";
import { execFileSync } from "node:child_process";

const GOOD = {
  version: 1,
  repos: [
    { name: "acme-api", path: "acme-api", remote: "git@github.com:acme-co/acme-api.git" },
    {
      name: "acme-web",
      path: "apps/acme-web",
      remote: "https://github.com/acme-co/acme-web.git",
      upstream: "https://github.com/acme-tmpl/acme-web.git",
    },
  ],
};

/** @param {unknown} manifest @returns {string} the parent folder */
function parentWith(manifest) {
  const root = mkdtempSync(path.join(tmpdir(), "ws-"));
  mkdirSync(path.join(root, ".xenomoon"));
  writeFileSync(
    path.join(root, WORKSPACE_FILE),
    typeof manifest === "string" ? manifest : JSON.stringify(manifest),
  );
  return root;
}

test("a well-formed manifest validates clean", () => {
  assert.deepEqual(validateManifest(GOOD), []);
});

test("shape errors are each named", () => {
  assert.deepEqual(validateManifest([]), ["manifest must be a JSON object"]);
  assert.match(validateManifest({ version: 2, repos: [] }).join("|"), /version must be 1/);
  assert.match(validateManifest({ version: 1, repos: [] }).join("|"), /non-empty array/);
  const errs = validateManifest({
    version: 1,
    repos: [
      { name: "acme-api", path: "acme-api", remote: 7, extra: 1 },
      { name: "acme-api", path: "../escape", remote: "x" },
      { name: "bad name", path: "/abs", remote: "x", mirror: "" },
      { name: "acme-sub", path: "acme-api/sub", remote: "x" },
    ],
  }).join("|");
  for (const re of [
    /repos\[0\]\.remote, when set, must be a string/,
    /unknown key "extra"/,
    /"acme-api" is a duplicate/,
    /"\.\.\/escape" must be a relative path/,
    /"\/abs" must be a relative path/,
    /"bad name" has unsafe characters/,
    /repos\[2\]\.mirror, when set/,
    /"acme-api\/sub" overlaps "acme-api"/,
  ])
    assert.match(errs, re);
});

test("loadWorkspace: absent file is null; present file resolves absolute dirs", () => {
  assert.equal(loadWorkspace(mkdtempSync(path.join(tmpdir(), "ws-none-"))), null);
  const root = parentWith(GOOD);
  const ws = loadWorkspace(root);
  assert.ok(ws);
  assert.deepEqual(
    ws.repos.map((r) => r.dir),
    [path.join(root, "acme-api"), path.join(root, "apps", "acme-web")],
  );
});

test("loadWorkspace: a broken or invalid file THROWS, never reads as 'no workspace'", () => {
  assert.throws(() => loadWorkspace(parentWith("{not json")), /not valid JSON/);
  assert.throws(() => loadWorkspace(parentWith({ version: 1, repos: [{}] })), /is invalid/);
});

test("findWorkspace walks up from a child folder to the parent", () => {
  const root = parentWith(GOOD);
  const deep = path.join(root, "acme-api", "src", "lib");
  mkdirSync(deep, { recursive: true });
  assert.equal(findWorkspace(deep)?.root, root);
});

test("repoFor: a path inside a child resolves to that child; the parent itself to none", () => {
  const root = parentWith(GOOD);
  mkdirSync(path.join(root, "apps", "acme-web", "src"), { recursive: true });
  const ws = loadWorkspace(root);
  assert.ok(ws);
  assert.equal(repoFor(ws, path.join(root, "apps", "acme-web", "src"))?.name, "acme-web");
  assert.equal(repoFor(ws, path.join(root, "acme-api"))?.name, "acme-api");
  assert.equal(repoFor(ws, root), null);
  assert.equal(repoFor(ws, path.join(root, "acme-api-old")), null, "a prefix is not a child");
});

test("githubSlug reads ssh and https GitHub remotes, nothing else", () => {
  assert.equal(githubSlug("git@github.com:acme-co/acme-api.git"), "acme-co/acme-api");
  assert.equal(githubSlug("https://github.com/acme-co/acme-web"), "acme-co/acme-web");
  assert.equal(githubSlug("ssh://git@github.com/acme-co/acme-ops.git"), "acme-co/acme-ops");
  assert.equal(githubSlug("git@git.example.com:acme-co/acme-api.git"), null);
});

/** A workspace of alpha-app and alpha-site under `acme`: alpha-app's list entry has `remote`,
 * alpha-site's none (`siteRemote` absent) or the one given; each child a git repo whose origin is
 * `acme/<name>-origin`. @param {string | undefined} appRemote @param {string} [siteRemote] */
function gitWorkspace(appRemote, siteRemote) {
  const root = mkdtempSync(path.join(tmpdir(), "ws-order-"));
  const repos = [
    { name: "alpha-app", path: "alpha-app", ...(appRemote === undefined ? {} : { remote: appRemote }) }, // prettier-ignore
    { name: "alpha-site", path: "alpha-site", ...(siteRemote === undefined ? {} : { remote: siteRemote }) }, // prettier-ignore
  ];
  mkdirSync(path.join(root, ".xenomoon"));
  writeFileSync(path.join(root, WORKSPACE_FILE), JSON.stringify({ version: 1, repos }));
  for (const name of ["alpha-app", "alpha-site"]) {
    const dir = path.join(root, name);
    execFileSync("git", ["init", "-q", dir]);
    execFileSync("git", ["-C", dir, "remote", "add", "origin", `git@github.com:acme/${name}-origin.git`]); // prettier-ignore
  }
  return root;
}
/** @param {string} root */
const slugs = (root) => projectRepos(root).map((r) => `${r.name}=${r.slug}`);

test("projectRepos: the repo list wins over an old .issuekit.json; an empty or absent remote goes to the git remote", () => {
  const root = gitWorkspace("git@github.com:acme/alpha-app.git", "");
  writeFileSync(path.join(root, "alpha-app", ".issuekit.json"), JSON.stringify({ repo: "acme/alpha-old" })); // prettier-ignore
  assert.deepEqual(slugs(root), ["alpha-app=acme/alpha-app", "alpha-site=acme/alpha-site-origin"]);
  const absent = gitWorkspace(undefined);
  assert.deepEqual(slugs(absent), ["alpha-app=acme/alpha-app-origin", "alpha-site=acme/alpha-site-origin"]); // prettier-ignore
});

test("projectRepos: a non-GitHub list remote goes to the repo's own .issuekit.json, then its git remote; none at all is null", () => {
  const root = gitWorkspace("git@git.example.com:acme/alpha-app.git", "");
  writeFileSync(path.join(root, "alpha-app", ".issuekit.json"), JSON.stringify({ repo: "acme/alpha-own" })); // prettier-ignore
  execFileSync("git", ["-C", path.join(root, "alpha-site"), "remote", "set-url", "origin", "git@git.example.com:acme/x.git"]); // prettier-ignore
  assert.deepEqual(slugs(root), ["alpha-app=acme/alpha-own", "alpha-site=null"]);
  assert.match(noRepoFound("alpha-site"), /^no GitHub repo was found for repo alpha-site: .*repo list.*\.issuekit\.json.*git remote/); // prettier-ignore
});

test("projectRepos: a child's broken .issuekit.json is skipped for its git remote and does not stop the other repo", () => {
  const root = gitWorkspace("git@github.com:acme/alpha-app.git", "");
  writeFileSync(path.join(root, "alpha-site", ".issuekit.json"), "{ broken");
  assert.deepEqual(slugs(root), ["alpha-app=acme/alpha-app", "alpha-site=acme/alpha-site-origin"]);
});

test("ownerBoardDir: the workspace root for a child, the dir itself outside a workspace", () => {
  const root = mkdtempSync(path.join(tmpdir(), "ws-owner-"));
  const child = path.join(root, "app");
  mkdirSync(path.join(root, ".xenomoon"), { recursive: true });
  mkdirSync(child);
  assert.equal(ownerBoardDir(child), child, "no manifest: the dir itself");
  const repos = [{ name: "app", path: "app", remote: "git@github.com:octo/app.git" }];
  writeFileSync(path.join(root, WORKSPACE_FILE), JSON.stringify({ version: 1, repos }));
  assert.equal(ownerBoardDir(child), root);
  assert.equal(ownerBoardDir(root), root);
  writeFileSync(path.join(root, WORKSPACE_FILE), "{ broken");
  assert.throws(() => ownerBoardDir(child), /not valid JSON/);
  assert.equal(ownerBoardDir(child, { lenient: true }), child);
});
