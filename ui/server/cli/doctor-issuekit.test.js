// #280: the doctor's issuekit row says the top folder of a project with several repos needs no init.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { isOtherCopy, issuekitRow, isWorkspaceTop, workspaceRepos } from "./doctor-issuekit.js";

const IK = "/fw/ui/server/cli/issuekit.js";
const TOP = "the top folder needs no init; each repo is set up on its own";
/** @type {import("./doctor-issuekit.js").IssuekitFacts} */
const BASE = {
  issuekit: IK,
  shipped: true,
  resolved: IK,
  stale: false,
  config: null,
  projectDir: "/p/alpha",
  workspaceTop: false,
};

test("the top folder of a project with several repos: no init advice, the row is ok", () => {
  const row = issuekitRow({ ...BASE, workspaceTop: true });
  assert.equal(row.ok, true);
  assert.equal(row.hard, false);
  assert.equal(row.label, `issuekit shipped (top folder of a project with several repos: ${TOP})`);
  assert.doesNotMatch(row.label, /run .*init|\.issuekit\.json/);
  const off = issuekitRow({ ...BASE, workspaceTop: true, resolved: null });
  assert.match(off.label, /each repo is set up on its own, not on PATH/);
});

test("every other folder keeps the old rows, and a missing or stale binary still wins", () => {
  const unbound = issuekitRow(BASE);
  assert.equal(unbound.ok, false);
  assert.match(unbound.label, /has no \.issuekit\.json — run `node .*issuekit\.js'? init`/);
  const bound = issuekitRow({ ...BASE, config: "/p/alpha/.issuekit.json" });
  assert.deepEqual(bound, {
    ok: true,
    hard: false,
    label: "issuekit ready (.issuekit.json bound)",
  });
  for (const workspaceTop of [false, true]) {
    const missing = issuekitRow({ ...BASE, workspaceTop, shipped: false });
    assert.equal(missing.ok, false);
    assert.match(missing.label, /^issuekit MISSING at /);
    const stale = issuekitRow({ ...BASE, workspaceTop, stale: true, resolved: "/other/ik" });
    assert.equal(stale.ok, false);
    assert.match(stale.label, /^issuekit on PATH resolves to \/other\/ik, NOT /);
  }
});

test("only a folder whose own repo list loads is a top folder; a broken list is not", () => {
  const dir = realpathSync(testTempDir("xm-doc-ik-"));
  const repos = ["alpha-app", "alpha-site"].map((name) => ({
    name,
    path: name,
    remote: `git@github.com:acme/${name}.git`,
  }));
  for (const r of repos) mkdirSync(path.join(dir, r.path, ".git"), { recursive: true });
  assert.equal(isWorkspaceTop(dir), false);
  mkdirSync(path.join(dir, ".xenomoon"));
  const list = path.join(dir, ".xenomoon", "workspace.json");
  writeFileSync(list, JSON.stringify({ version: 1, repos }));
  assert.equal(isWorkspaceTop(dir), true);
  assert.equal(isWorkspaceTop(path.join(dir, "alpha-app")), false);
  writeFileSync(list, "{ not json");
  assert.equal(isWorkspaceTop(dir), false);
});

test("the install's own copies (the CLI and the plugin's bin wrapper) are no other copy", () => {
  const own = [IK, "/fw/plugin/bin/issuekit"];
  assert.equal(isOtherCopy("/fw/plugin/bin/issuekit", own), false);
  assert.equal(isOtherCopy(IK, own), false);
  assert.equal(isOtherCopy("/other/ik", own), true);
  assert.equal(isOtherCopy(null, own), false);
});

test("a top folder names each repo found or not, and a broken repo file or repo list", () => {
  const dir = realpathSync(testTempDir("xm-doc-ik-repos-"));
  const repos = ["x", "y", "z"].map((name) => ({ name, path: name, remote: `git@github.com:acme/${name}.git` })); // prettier-ignore
  for (const r of repos) mkdirSync(path.join(dir, r.path, ".git"), { recursive: true });
  writeFileSync(path.join(dir, "x", ".issuekit.json"), "{}");
  writeFileSync(path.join(dir, "z", ".issuekit.json"), "{ broken");
  mkdirSync(path.join(dir, ".xenomoon"));
  writeFileSync(
    path.join(dir, ".xenomoon", "workspace.json"),
    JSON.stringify({ version: 1, repos }),
  );
  const ws = workspaceRepos(dir);
  assert.ok(ws && "repos" in ws);
  const row = issuekitRow({ ...BASE, workspaceTop: true, repos: ws.repos });
  assert.equal(row.ok, false);
  assert.match(row.label, /: x bound, y has no \.issuekit\.json, z: \.issuekit\.json is broken \(/);
  assert.match(row.label, /init` in y$/);
  assert.equal(issuekitRow({ ...BASE, workspaceTop: true, repos: [{ path: "x", bound: true }] }).ok, true); // prettier-ignore
  writeFileSync(path.join(dir, ".xenomoon", "workspace.json"), "{ nope");
  const broken = workspaceRepos(dir);
  assert.ok(broken && "listError" in broken);
  assert.match(
    issuekitRow({ ...BASE, listError: broken.listError }).label,
    /repo list .* is broken/,
  );
  const badConfig = issuekitRow({ ...BASE, config: "/p/alpha/.issuekit.json", configError: "bad JSON" }); // prettier-ignore
  assert.equal(badConfig.ok, false);
  assert.match(badConfig.label, /\.issuekit\.json is broken \(bad JSON\)/);
});

test("a top folder with one repo and worktrees of it beside: a project of one repo, not several", () => {
  const dir = realpathSync(testTempDir("xm-doc-ik-wt-"));
  mkdirSync(path.join(dir, "x", ".git", "worktrees"), { recursive: true });
  for (const wt of ["x-2", "x-3"]) {
    mkdirSync(path.join(dir, wt));
    writeFileSync(path.join(dir, wt, ".git"), `gitdir: ${path.join(dir, "x", ".git", "worktrees", wt)}\n`); // prettier-ignore
  }
  writeFileSync(path.join(dir, "x", ".issuekit.json"), "{}");
  mkdirSync(path.join(dir, ".xenomoon"));
  const repos = [{ name: "x", path: "x", remote: "git@github.com:acme/x.git" }];
  writeFileSync(path.join(dir, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos })); // prettier-ignore
  const ws = workspaceRepos(dir);
  assert.ok(ws && "repos" in ws);
  const row = issuekitRow({ ...BASE, workspaceTop: true, repos: ws.repos });
  assert.equal(row.ok, true);
  assert.equal(row.label, "issuekit shipped (top folder of a project with one repo: the top folder needs no init; the repo is set up on its own): x bound"); // prettier-ignore
});

test("a project whose issues live in a separate tracker (github.issuesRepo) is never told to run init in the code repo", () => {
  const one = issuekitRow({ ...BASE, issuesRepo: "acme/z" });
  assert.equal(one.ok, true, one.label);
  assert.match(one.label, /issues live in acme\/z/);
  assert.doesNotMatch(one.label, /init/);
  const repos = [
    { path: "x", bound: true },
    { path: "y", bound: false },
  ];
  const top = issuekitRow({ ...BASE, workspaceTop: true, repos, issuesRepo: "acme/z" });
  assert.equal(top.ok, true, top.label);
  assert.match(top.label, /issues live in acme\/z/);
  assert.doesNotMatch(top.label, /run .*init/);
  const bound = issuekitRow({ ...BASE, config: "/p/alpha/.issuekit.json", issuesRepo: "acme/z" });
  assert.match(bound.label, /\.issuekit\.json bound; issues live in acme\/z/);
});
