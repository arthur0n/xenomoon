// The repo's own folder updates itself after the issue that took its changes landed (#334, slice 4):
// equal files move into a backup and the folder fast-forwards; a file changed since, not listed or
// not landed keeps the folder, named; an edit made during the update is never lost.
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git, makeRepo } from "./issuekit-worktree-test-support.js";
import { mainState } from "./issuekit-cleanup.main.js";
import { readOwnState, updateOwnState } from "../../lib/own-folder-changes.js";

const PR = { way: "pr-into-main", main: "main", goLive: "none" };

/** A clone whose listed changes (`files`, written with `body`) issue 1 took; landed when `land`.
 * @param {string} prefix @param {Record<string, string>} files @param {boolean} land */
function taken(prefix, files, land) {
  const r = makeRepo(prefix);
  r.setWays(PR);
  for (const [f, body] of Object.entries(files)) writeFileSync(path.join(r.clone, f), body);
  updateOwnState(r.clone, (s) => {
    for (const file of Object.keys(files)) s.changes.push({ file, why: "order", at: "t" });
  });
  const made = r.verb(r.clone, ["1"]);
  assert.equal(made.status, 0, made.err);
  const wt = path.join(r.root, "proj-1");
  if (land) git(wt, ["push", "-q", "origin", "HEAD:main"]);
  git(r.clone, ["fetch", "-q", "origin"]);
  const spot = { dir: r.clone, main: "main", P: git(r.clone, ["rev-parse", "origin/main"]) };
  return { r, spot };
}

test("after landing, equal files move into a backup and the folder moves up to origin", () => {
  const { r, spot } = taken("ik-cl-own-", { "CLAUDE.md": "rules\n", "a.txt": "one, changed\n" }, true); // prettier-ignore
  assert.match(mainState(spot, false), /^dirty: 2 path\(s\), each the copy a landed issue took/);
  const line = mainState(spot, true);
  assert.match(line, /^moved 2 path\(s\) into the backup; fast-forwarded/);
  assert.equal(git(r.clone, ["rev-parse", "HEAD"]), spot.P);
  assert.equal(git(r.clone, ["status", "--porcelain"]), "");
  assert.equal(readFileSync(path.join(r.clone, "CLAUDE.md"), "utf8"), "rules\n");
  const backup = /backup: (.+)$/.exec(line)?.[1] ?? "";
  assert.equal(readFileSync(path.join(backup, "a.txt"), "utf8"), "one, changed\n");
  assert.deepEqual(readOwnState(r.clone).changes, [], "the list is level");
});

test("an edit made between the backup and the update survives", () => {
  const { r, spot } = taken("ik-cl-own-p0-", { "a.txt": "one, changed\n" }, true);
  const line = mainState(spot, true, {
    afterMove: () => {
      writeFileSync(path.join(r.clone, "a.txt"), "edited during the update\n");
    },
  });
  assert.match(line, /^stopped: /);
  assert.equal(readFileSync(path.join(r.clone, "a.txt"), "utf8"), "edited during the update\n");
  assert.equal(readOwnState(r.clone).changes.length, 1, "still listed");
});

test("a squash-shaped landing counts: main's tip holds the copy's content, the copy is no ancestor", () => {
  const { r, spot } = taken("ik-cl-own-sq-", { "a.txt": "one, changed\n" }, false);
  const wt = path.join(r.root, "proj-1");
  // A squash merge: one new commit on main with the same content, not the issue's commits.
  writeFileSync(path.join(r.other, "a.txt"), readFileSync(path.join(wt, "a.txt")));
  git(r.other, ["commit", "-qam", "Squashed issue 1"]);
  git(r.other, ["push", "-q", "origin", "HEAD:main"]);
  git(r.clone, ["fetch", "-q", "origin"]);
  const P = git(r.clone, ["rev-parse", "origin/main"]);
  assert.match(
    mainState({ ...spot, P }, true),
    /^moved 1 path\(s\) into the backup; fast-forwarded/,
  );
  assert.equal(readFileSync(path.join(r.clone, "a.txt"), "utf8"), "one, changed\n");
});

test("a staged version that differs from HEAD and from the copy keeps the folder", () => {
  const { r, spot } = taken("ik-cl-own-st-", { "a.txt": "one, changed\n" }, true);
  writeFileSync(path.join(r.clone, "a.txt"), "staged only\n");
  git(r.clone, ["add", "a.txt"]);
  writeFileSync(path.join(r.clone, "a.txt"), "one, changed\n");
  assert.match(mainState(spot, true), /a\.txt \(staged content differs\)/);
  assert.equal(git(r.clone, ["show", ":a.txt"]), "staged only");
});

test("a file changed since the issue took it, one not listed, and an issue not landed keep the folder, named", () => {
  const { r, spot } = taken("ik-cl-own-k-", { "CLAUDE.md": "rules\n" }, true);
  writeFileSync(path.join(r.clone, "CLAUDE.md"), "rules, again\n");
  writeFileSync(path.join(r.clone, "b.txt"), "other\n");
  const line = mainState(spot, true);
  assert.match(line, /^kept: 2 path\(s\)/);
  assert.match(line, /CLAUDE\.md \(changed since issue 1 took it; the next issue takes it\)/);
  assert.match(line, /b\.txt \(not listed\)/);
  assert.equal(readFileSync(path.join(r.clone, "CLAUDE.md"), "utf8"), "rules, again\n");
  const late = taken("ik-cl-own-l-", { "CLAUDE.md": "rules\n" }, false);
  assert.match(mainState(late.spot, true), /CLAUDE\.md \(issue 1 has not landed\)/);
  assert.ok(existsSync(path.join(late.r.clone, "CLAUDE.md")));
});
