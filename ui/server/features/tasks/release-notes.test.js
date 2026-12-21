// The framework's release notes (#183): the commit titles from the project's last seen framework
// commit to HEAD, at most 30 then `and N more`, nothing once marked seen; no seen file or an
// unreadable one starts at ORIG_HEAD, else HEAD; HEAD is saved at once only when that gives no
// notes. One temp repo for the file.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { markNotesSeen, releaseNotes, seenPath } from "./release-notes.js";
import { clearPause, setPause } from "./pause.js";
import { tempGitRepo } from "../../core/test-git-repo.js";

const fw = tempGitRepo("xm-release-notes-");
const root = mkdtempSync(path.join(tmpdir(), "xm-release-projects-"));
after(() => {
  fw.remove();
  rmSync(root, { recursive: true, force: true });
});
const repo = fw.dir;
const head = fw.commits(Array.from({ length: 35 }, (_, i) => `c${i + 1}`));
const SHAS = fw.git(["rev-list", "--reverse", head]).split("\n");
const MISSING = "0123456789abcdef0123456789abcdef01234567";

let n = 0;
/** A fresh project folder whose seen commit is `commit` (none when null).
 * @param {string | null} commit @returns {string} */
function project(commit) {
  const dir = path.join(root, `project-${(n += 1)}`);
  mkdirSync(dir);
  if (commit) {
    mkdirSync(path.dirname(seenPath(dir)), { recursive: true });
    writeFileSync(seenPath(dir), JSON.stringify({ commit }));
  }
  return dir;
}

/** The saved seen commit, or null with no file. @param {string} dir @returns {unknown} */
function seen(dir) {
  if (!existsSync(seenPath(dir))) return null;
  const raw = /** @type {unknown} */ (JSON.parse(readFileSync(seenPath(dir), "utf8")));
  return /** @type {{ commit: unknown }} */ (raw).commit;
}

/** The title lines of a notes text (its first line is the heading). @param {string | null} text */
const lines = (text) => (text ?? "").split("\n").slice(1);

test("the titles from the seen commit to HEAD, newest first; nothing once marked seen", () => {
  const dir = project(SHAS[31] ?? "");
  assert.deepEqual(lines(releaseNotes(dir, repo)), ["- c35", "- c34", "- c33"]);
  assert.deepEqual(lines(releaseNotes(dir, repo)), ["- c35", "- c34", "- c33"], "not sent: shown again"); // prettier-ignore
  markNotesSeen(dir, repo);
  assert.equal(seen(dir), SHAS[34]);
  assert.equal(releaseNotes(dir, repo), null);
});

test("more than 30 titles give 30 lines, then 'and N more'", () => {
  const out = lines(releaseNotes(project(SHAS[0] ?? ""), repo));
  assert.equal(out.length, 31);
  assert.equal(out[0], "- c35");
  assert.equal(out[29], "- c6");
  assert.equal(out[30], "and 4 more");
});

test("a paused project or a folder git cannot read gives nothing", () => {
  const dir = project(SHAS[0] ?? "");
  setPause(dir, "2026-12-20T10:00:00.000Z");
  assert.equal(releaseNotes(dir, repo), null);
  clearPause(dir);
  assert.equal(releaseNotes(dir, root), null);
});

test("no seen file starts at ORIG_HEAD and saves nothing until marked seen", () => {
  fw.git(["update-ref", "ORIG_HEAD", SHAS[33] ?? ""]);
  const dir = project(null);
  assert.deepEqual(lines(releaseNotes(dir, repo)), ["- c35"]);
  assert.equal(seen(dir), null, "not sent yet: not seen");
  markNotesSeen(dir, repo);
  assert.equal(releaseNotes(dir, repo), null);
});

test("a seen commit not in the repo starts at ORIG_HEAD, else HEAD and saves HEAD, and the next commit is listed", () => {
  fw.git(["update-ref", "ORIG_HEAD", SHAS[33] ?? ""]);
  const withOrig = project(MISSING);
  assert.deepEqual(lines(releaseNotes(withOrig, repo)), ["- c35"]);
  assert.equal(seen(withOrig), MISSING, "notes: HEAD waits for markNotesSeen");
  fw.git(["update-ref", "-d", "ORIG_HEAD"]);
  const noOrig = project(MISSING);
  assert.equal(releaseNotes(noOrig, repo), null);
  assert.equal(seen(noOrig), SHAS[34], "no notes: HEAD saved at once");
  fw.commits(["c36"]);
  assert.deepEqual(lines(releaseNotes(noOrig, repo)), ["- c36"]);
});
