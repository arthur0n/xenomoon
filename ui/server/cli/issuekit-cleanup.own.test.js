// The repo's own folder updates itself after the issue that took its changes landed (#334, slice 4):
// equal files move into a backup and the folder fast-forwards; a file changed since, not listed or
// not landed keeps the folder, named; an edit made during the update is never lost.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { git, makeRepo } from "./issuekit-worktree-test-support.js";
import { mainState } from "./issuekit-cleanup.main.js";
import { markTaken, saveCopy } from "./issuekit-worktree.own.js";
import { giveBack, listChange, markLanded, readOwnState, updateOwnState } from "../../lib/own-folder-changes.js"; // prettier-ignore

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

// Squash-shaped landings (#334 proof): the issue's own edits land with the changes it took, so
// main never holds the copy as it was. Publish marks the issue landed after the confirmed merge.

/** @typedef {ReturnType<typeof makeRepo>} Repo */

/** Write `files` under `dir`. @param {string} dir @param {Record<string, string>} files */
function write(dir, files) {
  for (const [f, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    writeFileSync(path.join(dir, f), body);
  }
}

/** A repo built in worktrees. @param {string} prefix */
function repo(prefix) {
  const r = makeRepo(prefix);
  r.setWays(PR);
  return r;
}

/** The owner changes `files` in the main checkout; each is listed (`as`: the listed name).
 * @param {Repo} r @param {Record<string, string>} files @param {string} [as] */
function change(r, files, as) {
  write(r.clone, files);
  updateOwnState(r.clone, (s) => {
    for (const file of as ? [as] : Object.keys(files)) listChange(s, { file, why: "order" });
  });
}

/** Issue `issue` takes the listed changes no issue took yet, as issuekit worktree does.
 * @param {Repo} r @param {string} issue @param {string[]} paths */
function take(r, issue, paths) {
  const copy = saveCopy(r.clone, paths, issue);
  assert.ok("sha" in copy);
  assert.ok(markTaken(r.clone, undefined, issue, copy.sha, paths));
}

/** Issue `issue` lands by squash: one new commit on main with `files` as the issue left them, then
 * Publish marks it landed. The spot after the fetch. @param {Repo} r
 * @param {string} issue @param {Record<string, string>} files */
function squash(r, issue, files) {
  git(r.other, ["pull", "-q", "origin", "main"]);
  write(r.other, files);
  git(r.other, ["add", "-A"]);
  git(r.other, ["commit", "-qm", `Squashed issue ${issue}`]);
  git(r.other, ["push", "-q", "origin", "HEAD:main"]);
  assert.ok(markLanded(r.clone, undefined, issue));
  git(r.clone, ["fetch", "-q", "origin"]);
  return { dir: r.clone, main: "main", P: git(r.clone, ["rev-parse", "origin/main"]) };
}

/** The folder moved up to origin and is level. @param {Repo} r
 * @param {{ P: string }} spot @param {string} line */
function level(r, spot, line) {
  assert.match(line, /^moved \d+ path\(s\) into the backup; fast-forwarded/);
  assert.equal(git(r.clone, ["rev-parse", "HEAD"]), spot.P);
  assert.equal(git(r.clone, ["status", "--porcelain"]), "");
  assert.deepEqual(readOwnState(r.clone).changes, [], "the list is level");
}

test("an issue that also edited the README it took lands by squash: the folder updates", () => {
  const r = repo("ik-cl-own-ed-");
  change(r, { "README.md": "draft\n" });
  take(r, "1", ["README.md"]);
  const spot = squash(r, "1", { "README.md": "draft\nand the issue's line\n" });
  level(r, spot, mainState(spot, true));
  assert.equal(readFileSync(path.join(r.clone, "README.md"), "utf8"), "draft\nand the issue's line\n"); // prettier-ignore
});

test("a file made level with main after its issue landed: nothing to update, the entry leaves", () => {
  const r = repo("ik-cl-own-lv-");
  change(r, { "README.md": "draft\n" });
  take(r, "1", ["README.md"]);
  const spot = squash(r, "1", { "README.md": "draft\nand the issue's line\n" });
  writeFileSync(path.join(r.clone, "README.md"), "draft\nand the issue's line\n");
  level(r, spot, mainState(spot, true));
});

test("issue 3 took README and landed, issue 4 took it again level with main and landed: the folder moves", () => {
  const r = repo("ik-cl-own-34-");
  change(r, { "README.md": "draft\n" });
  take(r, "3", ["README.md"]);
  squash(r, "3", { "README.md": "draft\nissue 3\n" });
  change(r, { "README.md": "draft\nissue 3\n" });
  take(r, "4", ["README.md"]);
  const spot = squash(r, "4", { "b.txt": "issue 4\n" });
  level(r, spot, mainState(spot, true));
});

test("a file changed again after issue A took it updates the folder one issue later", () => {
  const r = repo("ik-cl-own-ab-");
  change(r, { "README.md": "one\n" });
  take(r, "1", ["README.md"]);
  change(r, { "README.md": "two\n" });
  const first = squash(r, "1", { "README.md": "one\nissue 1\n" });
  assert.match(mainState(first, true), /README\.md \(changed since issue 1 took it; the next issue takes it\)/); // prettier-ignore
  take(r, "2", ["README.md"]);
  assert.match(mainState(first, true), /README\.md \(issue 2 has not landed\)/);
  assert.equal(readFileSync(path.join(r.clone, "README.md"), "utf8"), "two\n");
  const spot = squash(r, "2", { "README.md": "one\nissue 1\ntwo\n" });
  level(r, spot, mainState(spot, true));
});

test("after a give-back and a retake the newest copy is the one taken last, not the one listed last", () => {
  const r = repo("ik-cl-own-gb-");
  change(r, { "README.md": "one\n" });
  take(r, "1", ["README.md"]);
  change(r, { "README.md": "two\n" });
  take(r, "2", ["README.md"]);
  assert.ok(giveBack(r.clone, "1"));
  change(r, { "README.md": "three\n" });
  take(r, "3", ["README.md"]);
  assert.deepEqual(readOwnState(r.clone).changes.map((c) => c.issue), ["3", "2"], "the retaken entry is listed first"); // prettier-ignore
  squash(r, "2", { "README.md": "two\nissue 2\n" });
  const spot = squash(r, "3", { "README.md": "three\nissue 3\n" });
  level(r, spot, mainState(spot, true));
});

test("a library record issue that rewrites a taken index.md updates the folder", () => {
  const r = repo("ik-cl-own-lib-");
  change(r, { "docs/library/index.md": "- a\n", "docs/library/a.md": "a\n" }, "docs/library");
  take(r, "5", ["docs/library"]);
  const spot = squash(r, "5", { "docs/library/index.md": "- a\n- b\n", "docs/library/a.md": "a\n", "docs/library/b.md": "b\n" }); // prettier-ignore
  level(r, spot, mainState(spot, true));
  assert.equal(readFileSync(path.join(r.clone, "docs/library/index.md"), "utf8"), "- a\n- b\n");
});
