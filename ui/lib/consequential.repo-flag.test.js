// #99 fix round: gh's repo flag in every form gh accepts (probed on gh 2.82.1 with read-only
// `gh pr view`): `-R x`, `-Rx`, `-R=x`, `--repo x`, `--repo=x`, a short cluster `-sRx`, the flag
// before the subcommand (`gh -R x pr …`, `gh pr -R x …`), and GH_REPO. A repo the words cannot
// resolve fails closed: a framework merge by another door.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readCommand } from "./consequential.read.js";

const FW = "/work/acme-forge";
const PROJ = "/work/alpha-project";
/** @param {string} cmd @param {string} cwd */
const fwMerge = (cmd, cwd) =>
  readCommand(cmd, { cwd, frameworkDir: FW, frameworkRepo: "acme/forge" }).frameworkMerge;

test("repo flag: every form gh reads names the framework from a project folder", () => {
  for (const cmd of [
    "gh pr merge 42 -Racme/forge --squash",
    "gh pr merge 42 -R=acme/forge",
    "gh pr merge 42 -sRacme/forge",
    "gh pr merge 42 -sR acme/forge",
    "gh -R acme/forge pr merge 42",
    "gh pr -R acme/forge merge 42",
    "gh pr merge 42 --repo acme/forge",
    "GH_REPO=acme/forge gh pr merge 42",
    "export GH_REPO=acme/forge; gh pr merge 42",
  ]) {
    assert.equal(readCommand(cmd).merge, true, cmd);
    assert.equal(fwMerge(cmd, PROJ), true, cmd);
  }
});

test("repo flag: a repo the words cannot resolve fails closed (a framework merge)", () => {
  for (const cmd of [
    "gh pr merge 42 -R",
    'gh pr merge 42 -R "$REPO"',
    "gh pr merge 42 -R ''",
    "gh pr merge 42 --repo=forge",
  ])
    assert.equal(fwMerge(cmd, PROJ), true, cmd);
});

test("repo flag: another repo in any form, or none from a project, is no framework merge", () => {
  for (const cmd of [
    "gh pr merge 42 -Ralpha-org/beta --squash",
    "gh -R alpha-org/beta pr merge 42",
    "gh pr merge 42 -t subject -b body",
    "gh pr view 42 -Racme/forge",
  ])
    assert.equal(fwMerge(cmd, cmd.includes("beta") ? FW : PROJ), false, cmd);
});

test("gh api: a flag before `api` and GH_REPO with placeholders still name the repo", () => {
  for (const cmd of [
    "gh --method PUT api repos/acme/forge/pulls/7/merge",
    "GH_REPO=acme/forge gh api -X PUT repos/{owner}/{repo}/pulls/7/merge",
  ])
    assert.equal(fwMerge(cmd, PROJ), true, cmd);
  assert.equal(fwMerge("gh api -X PUT repos/{owner}/{repo}/pulls/7/merge", PROJ), false);
  assert.equal(fwMerge("gh api -X PUT repos/{owner}/{repo}/pulls/7/merge", FW), true);
});

// #99 round 2: GH_REPO counts only where the shell sets it for that gh process.
test("GH_REPO as an argument of another command is ignored: the framework folder decides", () => {
  for (const cmd of [
    "echo GH_REPO=alpha-org/beta; gh pr merge 42",
    "printf '%s\\n' GH_REPO=alpha-org/beta && gh pr merge 42",
  ])
    assert.equal(fwMerge(cmd, FW), true, cmd);
  assert.equal(fwMerge("echo GH_REPO=acme/forge; gh pr merge 42", PROJ), false);
});

test("GH_REPO as an assignment prefix of the gh command itself names the repo", () => {
  for (const cmd of [
    "GH_REPO=alpha-org/beta gh pr merge 42",
    "env GH_REPO=alpha-org/beta gh pr merge 42",
    "rtk proxy env GH_REPO=alpha-org/beta gh pr merge 42",
  ]) {
    assert.equal(fwMerge(cmd, FW), false, cmd);
    assert.equal(fwMerge(cmd.replace("alpha-org/beta", "acme/forge"), PROJ), true, cmd);
  }
});

test("GH_REPO set anywhere else fails closed: a framework merge by another door", () => {
  for (const cmd of [
    "export GH_REPO=alpha-org/beta; gh pr merge 42",
    "GH_REPO=alpha-org/beta; gh pr merge 42",
    "(export GH_REPO=alpha-org/beta); gh pr merge 42",
    "declare -x GH_REPO=alpha-org/beta; gh pr merge 42",
    'bash -c "export GH_REPO=alpha-org/beta"; gh pr merge 42',
    "GH_REPO=alpha-org/beta gh pr view 1; GH_REPO=alpha-org/beta gh pr merge 42",
  ])
    assert.equal(fwMerge(cmd, PROJ), true, cmd);
});
