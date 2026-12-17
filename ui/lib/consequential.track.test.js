// #197: a hand-typed branch that would track a base is refused; one that would not passes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { TRACK_BASE_DENY, trackBaseDeny, trackFactsAt } from "./consequential.track.js";

/** A git runner that answers `git remote` and `git config --get branch.autoSetupMerge`.
 * @param {string} auto the config value, "" when unset */
const fakeGit =
  (auto = "") =>
  (/** @type {string} */ _dir, /** @type {string[]} */ args) =>
    args[0] === "remote"
      ? { status: 0, stdout: "origin\nupstream\n" }
      : { status: auto ? 0 : 1, stdout: auto ? `${auto}\n` : "" };

/** @param {string} cmd @param {string} [auto] */
const deny = (cmd, auto) => trackBaseDeny(cmd, "/repo", ["main", "develop"], fakeGit(auto));

test("a branch made from a remote base, or set to follow one, is refused", () => {
  for (const cmd of [
    "git switch -C x origin/develop",
    "git switch --force-create x origin/develop",
    "git checkout -B x origin/main",
    "rtk git branch x upstream/develop",
    "git branch -u origin/develop x",
    "git branch --no-track -u origin/develop x",
    "git branch --set-upstream-to=origin/main x",
    "git checkout -b x -t develop",
    "git branch -c develop mine",
    'sh -c "git switch -c x origin/develop"',
  ])
    assert.equal(deny(cmd), TRACK_BASE_DENY, cmd);
});

test("--no-track, a base itself, a non-base start and other git commands pass", () => {
  for (const cmd of [
    "git branch --no-track x origin/develop",
    "git switch -c x --no-track origin/develop",
    "git switch -c develop origin/develop",
    "git branch -u origin/develop develop",
    "git branch x",
    "git branch x develop",
    "git switch -c x origin/feature",
    "git switch develop",
    "git branch -vv",
    'grep "git switch -c x origin/develop" notes.md',
  ])
    assert.equal(deny(cmd), null, cmd);
});

test("branch.autoSetupMerge always or inherit makes a local base start track it", () => {
  assert.equal(deny("git branch x develop", "always"), TRACK_BASE_DENY);
  assert.equal(deny("git switch -c x main", "inherit"), TRACK_BASE_DENY);
  assert.equal(deny("git branch --no-track x develop", "always"), null);
  assert.equal(deny("git branch x", "always"), null);
});

test("the git facts: the way's bases plus the usual ones, origin always among the remotes", () => {
  const f = trackFactsAt("/repo", ["trunk", "dev"], fakeGit("Always"));
  assert.deepEqual(f.bases, ["trunk", "dev", "main", "master", "develop"]);
  assert.deepEqual(f.remotes, ["origin", "upstream"]);
  assert.equal(f.autoSetupMerge, "always");
  const none = trackFactsAt("/x", [], () => ({ status: 128, stdout: "" }));
  assert.deepEqual(none.remotes, ["origin"]);
  assert.equal(none.autoSetupMerge, "");
});
