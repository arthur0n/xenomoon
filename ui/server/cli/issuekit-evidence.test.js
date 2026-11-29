// The evidence folder, tested in temp dirs only: never the repo's .xenomoon, never ~/.xenomoon.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { evidenceDir, saveEvidence, removeEvidence } from "./issuekit-evidence.js";

const R = "o/r";
const NOW = new Date("2026-11-29T15:26:27.123Z");
const fresh = () => realpathSync(mkdtempSync(path.join(tmpdir(), "evidence-test-")));
/** @param {string} dir @param {string} name @param {string|Buffer} body */
const put = (dir, name, body) => {
  const p = path.join(dir, name);
  writeFileSync(p, body);
  return p;
};
/** @param {string} dir */
const list = (dir) => (existsSync(dir) ? readdirSync(dir).sort() : null);

test("evidenceDir: the issue's folder; anything but a positive whole number throws", () => {
  assert.equal(evidenceDir("/p", R, 114), path.join("/p", ".xenomoon", "evidence", "o__r", "114"));
  assert.equal(evidenceDir("/p", R, "7"), path.join("/p", ".xenomoon", "evidence", "o__r", "7"));
  for (const bad of [0, -1, 1.5, "01", "0", "", "../1", "1/..", " 1", NaN, null, undefined])
    assert.throws(() => evidenceDir("/p", R, /** @type {any} */ (bad)), /not an issue number/);
});

test("evidenceDir: keyed by repository AND issue; a repo outside [A-Za-z0-9._-] owner/name throws, never a path", () => {
  assert.equal(
    evidenceDir("/p", "Octo/App.js", 3),
    path.join("/p", ".xenomoon", "evidence", "octo__app.js", "3"),
  );
  for (const bad of [
    "",
    "o",
    "o/",
    "/r",
    "o/r/x",
    "o/..\\x",
    "o r/x",
    "o/r\n",
    "a__b/r",
    "a_/r",
    null,
    7,
  ])
    assert.throws(
      () => evidenceDir("/p", /** @type {any} */ (bad), 3),
      /is not owner\/name.*Pass the repository as owner\/name/,
      JSON.stringify(bad),
    );
});

test("two repositories with the same issue number keep apart: removing o/second#7 leaves o/first#7", () => {
  const proj = fresh();
  const src = fresh();
  const a = saveEvidence({
    projectDir: proj,
    repo: "o/first",
    issue: 7,
    kind: "attempt",
    file: put(src, "a", "A"),
    now: NOW,
  });
  assert.deepEqual(a, {
    path: ".xenomoon/evidence/o__first/7/2026-11-29T15-26-27Z-attempt.txt",
    created: [
      ".xenomoon/evidence/o__first/7",
      ".xenomoon/evidence/o__first",
      ".xenomoon/evidence",
      ".xenomoon",
    ],
  });
  assert.deepEqual(removeEvidence(proj, "o/second", 7), { removed: 0 });
  assert.equal(readFileSync(path.join(proj, a.path), "utf8"), "A", "o/first#7 kept");
  const bad = saveEvidence({
    projectDir: proj,
    repo: "o/../x",
    issue: 7,
    kind: "qa",
    file: put(src, "b", "B"),
  });
  assert.ok("error" in bad && /Pass the repository as owner\/name/.test(bad.error));
  assert.match(String(removeEvidence(proj, "o/../x", 7).error), /not owner\/name/);
  assert.deepEqual(list(path.join(proj, ".xenomoon", "evidence")), ["o__first"], "nothing else");
});

test("saveEvidence: copies the file and returns the path relative to the project", () => {
  const proj = fresh();
  const src = put(fresh(), "out.txt", "line one\nline two\n");
  mkdirSync(path.join(proj, ".xenomoon"));
  const r = /** @type {{ path: string }} */ (
    saveEvidence({ projectDir: proj, repo: R, issue: 114, kind: "qa", file: src, now: NOW })
  );
  assert.deepEqual(r, {
    path: ".xenomoon/evidence/o__r/114/2026-11-29T15-26-27Z-qa.txt",
    created: [".xenomoon/evidence/o__r/114", ".xenomoon/evidence/o__r", ".xenomoon/evidence"],
  });
  const again = saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 114,
    kind: "qa",
    file: src,
    now: NOW,
  });
  assert.deepEqual("created" in again && again.created, [], "an existing folder is not reported");
  assert.equal(readFileSync(path.join(proj, ...r.path.split("/")), "utf8"), "line one\nline two\n");
});

test("saveEvidence: a second file in the same second gets a counter and the first stays", () => {
  const proj = fresh();
  const src = fresh();
  const a = saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 5,
    kind: "review",
    file: put(src, "a", "A"),
    now: NOW,
  });
  const b = saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 5,
    kind: "review",
    file: put(src, "b", "B"),
    now: NOW,
  });
  assert.ok("path" in a && "path" in b);
  assert.equal(b.path, ".xenomoon/evidence/o__r/5/2026-11-29T15-26-27Z-review-2.txt");
  assert.equal(readFileSync(path.join(proj, a.path), "utf8"), "A");
  assert.equal(readFileSync(path.join(proj, b.path), "utf8"), "B");
});

test("saveEvidence: every refusal says what to do and writes nothing", () => {
  const proj = fresh();
  const src = fresh();
  const text = put(src, "ok.txt", "fine");
  const link = path.join(src, "link.txt");
  symlinkSync(text, link);
  /** @type {Array<[string, Record<string, unknown>, RegExp]>} */
  const cases = [
    ["missing file", { file: path.join(src, "nope") }, /does not exist\. Write/],
    ["no file", { file: undefined }, /no file given\. Pass/],
    ["a folder", { file: src }, /not a regular file\. Pass/],
    ["a symlink", { file: link }, /symbolic link.*Pass the real file/],
    [
      "over 1 MB",
      { file: put(src, "big", Buffer.alloc(1024 * 1024 + 1, 97)) },
      /over the 1 MB limit\. Keep/,
    ],
    [
      "not text",
      { file: put(src, "bin", Buffer.from([65, 0, 66])) },
      /not text.*Save the text output/,
    ],
    ["unknown kind", { kind: "nonsense" }, /not a record kind\. Use one of/],
    ["bad issue", { issue: "../2" }, /not an issue number\. Pass/],
    ["bad repo", { repo: "o/r/../x" }, /not owner\/name.*Pass the repository/],
    ["no project", { projectDir: path.join(proj, "gone") }, /does not exist\. Pass the project/],
  ];
  for (const [what, over, re] of cases) {
    const args = { projectDir: proj, repo: R, issue: 9, kind: "qa", file: text, now: NOW, ...over };
    const r = saveEvidence(/** @type {any} */ (args));
    assert.ok("error" in r, `${what}: refused`);
    assert.match(r.error, re, what);
    assert.deepEqual(list(proj), [], `${what}: nothing written`);
  }
  assert.ok(existsSync(text), "the link's target is untouched");
});

test("saveEvidence: .xenomoon/evidence linked outside the project is refused, no file written", () => {
  const proj = fresh();
  const outside = fresh();
  mkdirSync(path.join(proj, ".xenomoon"));
  symlinkSync(outside, path.join(proj, ".xenomoon", "evidence"));
  const r = saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 3,
    kind: "qa",
    file: put(fresh(), "f", "x"),
    now: NOW,
  });
  assert.ok("error" in r);
  assert.match(r.error, /outside the project.*Remove the link/);
  assert.deepEqual(list(outside), [], "nothing is created where the link points");
});

test("removeEvidence: removes the files and the folder; a missing folder is 0", () => {
  const proj = fresh();
  const src = fresh();
  saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 8,
    kind: "qa",
    file: put(src, "a", "A"),
    now: NOW,
  });
  saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 8,
    kind: "qa",
    file: put(src, "b", "B"),
    now: NOW,
  });
  saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 80,
    kind: "qa",
    file: put(src, "c", "C"),
    now: NOW,
  });
  assert.deepEqual(removeEvidence(proj, R, 8), { removed: 2 });
  assert.equal(existsSync(evidenceDir(proj, R, 8)), false);
  assert.deepEqual(
    list(evidenceDir(proj, R, 80)),
    ["2026-11-29T15-26-27Z-qa.txt"],
    "other issue kept",
  );
  assert.deepEqual(removeEvidence(proj, R, 8), { removed: 0 });
  assert.match(String(removeEvidence(proj, R, "08").error), /not an issue number/);
});

test("removeEvidence: a sub-folder or a link inside stops it before anything is removed", () => {
  for (const make of ["dir", "link"]) {
    const proj = fresh();
    const outside = fresh();
    const victim = put(outside, "keep.txt", "keep");
    saveEvidence({
      projectDir: proj,
      repo: R,
      issue: 4,
      kind: "qa",
      file: put(fresh(), "a", "A"),
      now: NOW,
    });
    const dir = evidenceDir(proj, R, 4);
    if (make === "dir") mkdirSync(path.join(dir, "zz"));
    else symlinkSync(victim, path.join(dir, "zz"));
    const before = list(dir);
    const r = removeEvidence(proj, R, 4);
    assert.equal(r.removed, 0, make);
    assert.match(
      String(r.error),
      /zz is not a regular file, so nothing was removed\. Move it/,
      make,
    );
    assert.deepEqual(list(dir), before, `${make}: folder unchanged`);
    assert.equal(readFileSync(victim, "utf8"), "keep", `${make}: outside file untouched`);
  }
});

test("saveEvidence: the ISSUE's own folder linked to another directory is refused and nothing lands there", () => {
  const proj = fresh();
  const outside = fresh();
  mkdirSync(path.join(proj, ".xenomoon", "evidence", "o__r"), { recursive: true });
  symlinkSync(outside, path.join(proj, ".xenomoon", "evidence", "o__r", "7"));
  const r = saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 7,
    kind: "qa",
    file: put(fresh(), "f", "x"),
    now: NOW,
  });
  assert.ok("error" in r);
  assert.match(r.error, /outside the project.*Remove the link/);
  assert.deepEqual(list(outside), []);
  const up = fresh();
  symlinkSync(outside, path.join(up, ".xenomoon"));
  const r2 = saveEvidence({
    projectDir: up,
    repo: R,
    issue: 7,
    kind: "qa",
    file: put(fresh(), "g", "x"),
  });
  assert.ok("error" in r2);
  assert.match(r2.error, /outside the project/);
  // the real path is checked BEFORE anything is created: nothing lands where the link points
  assert.deepEqual(list(outside), []);
  assert.deepEqual(list(up), [".xenomoon"]);
});

test("issue numbers that look like 7 but are not: refused by save, remove and evidenceDir; the number 7.0 is 7", () => {
  const proj = fresh();
  const other = saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 8,
    kind: "qa",
    file: put(fresh(), "o", "o"),
  });
  assert.ok("path" in other);
  for (const bad of ["7/../8", "7 ", "7.0", "7\n", "+7", "0x7", "7e0"]) {
    assert.throws(() => evidenceDir(proj, R, bad), /not an issue number/, JSON.stringify(bad));
    const s = saveEvidence({
      projectDir: proj,
      repo: R,
      issue: bad,
      kind: "qa",
      file: put(fresh(), "f", "x"),
    });
    assert.ok("error" in s && /not an issue number/.test(s.error), JSON.stringify(bad));
    assert.match(String(removeEvidence(proj, R, bad).error), /not an issue number/);
  }
  assert.deepEqual(list(evidenceDir(proj, R, 8)), [path.basename(other.path)], "issue 8 untouched");
  assert.equal(evidenceDir(proj, R, 7.0), evidenceDir(proj, R, "7"));
});

test("saveEvidence: a file of exactly 1 MB is saved whole; one byte more is refused", () => {
  const proj = fresh();
  const src = fresh();
  const exact = put(src, "exact", Buffer.alloc(1024 * 1024, 97));
  const r = saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 3,
    kind: "qa",
    file: exact,
    now: NOW,
  });
  assert.ok("path" in r);
  assert.equal(readFileSync(path.join(proj, r.path)).length, 1024 * 1024);
  const over = saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 3,
    kind: "qa",
    file: put(src, "over", Buffer.alloc(1024 * 1024 + 1, 97)),
    now: NOW,
  });
  assert.ok("error" in over);
  assert.equal(list(evidenceDir(proj, R, 3))?.length, 1);
});

test("saveEvidence: only the first 8 KB is probed for a NUL byte — a NUL at byte 8191 is refused, at 8192 it is saved", () => {
  const proj = fresh();
  const src = fresh();
  const withNulAt = (/** @type {number} */ i) => {
    const b = Buffer.alloc(9000, 97);
    b[i] = 0;
    return b;
  };
  const inside = saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 4,
    kind: "qa",
    file: put(src, "in", withNulAt(8191)),
  });
  assert.ok("error" in inside && /not text/.test(inside.error));
  const after = saveEvidence({
    projectDir: proj,
    repo: R,
    issue: 4,
    kind: "qa",
    file: put(src, "out", withNulAt(8192)),
  });
  // the code's behaviour: a binary tail past the probe is accepted as text, bytes kept as they are
  assert.ok("path" in after);
  assert.equal(readFileSync(path.join(proj, after.path))[8192], 0);
});

test(
  "removeEvidence: a read-only FILE inside is removed (unlink needs the folder, not the file); a read-only FOLDER is { removed: 0, error }, never a throw",
  { skip: process.getuid?.() === 0 },
  () => {
    const proj = fresh();
    const src = fresh();
    const a = saveEvidence({
      projectDir: proj,
      repo: R,
      issue: 5,
      kind: "qa",
      file: put(src, "a", "A"),
      now: NOW,
    });
    assert.ok("path" in a);
    chmodSync(path.join(proj, a.path), 0o444);
    assert.deepEqual(removeEvidence(proj, R, 5), { removed: 1 });
    assert.equal(existsSync(evidenceDir(proj, R, 5)), false);
    saveEvidence({
      projectDir: proj,
      repo: R,
      issue: 6,
      kind: "qa",
      file: put(src, "b", "B"),
      now: NOW,
    });
    const dir = evidenceDir(proj, R, 6);
    chmodSync(dir, 0o555);
    try {
      const r = removeEvidence(proj, R, 6);
      assert.equal(r.removed, 0);
      assert.match(String(r.error), /could not be removed \(EACCES.*Make it writable/);
    } finally {
      chmodSync(dir, 0o755);
    }
    assert.equal(list(dir)?.length, 1);
  },
);

test("removeEvidence: an issue folder that resolves outside the project is left alone", () => {
  const proj = fresh();
  const outside = fresh();
  put(outside, "keep.txt", "keep");
  mkdirSync(path.join(proj, ".xenomoon", "evidence", "o__r"), { recursive: true });
  symlinkSync(outside, path.join(proj, ".xenomoon", "evidence", "o__r", "6"));
  const r = removeEvidence(proj, R, 6);
  assert.equal(r.removed, 0);
  // The folder check itself refuses (it names the folder, not a file found inside it).
  assert.match(String(r.error), /o__r[/\\]6 is not a regular file, so nothing was removed/);
  assert.deepEqual(list(outside), ["keep.txt"]);
});

test("saveEvidence: a write that creates the file and then fails (disk full) returns { error }, leaves no partial file and no new folder", () => {
  /** @param {string} file @param {Buffer} bytes @param {{ flag: string }} opts */
  const diskFull = (file, bytes, opts) => {
    writeFileSync(file, bytes.subarray(0, 1), opts);
    throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
  };
  const src = put(fresh(), "out.txt", "some output");
  const proj = fresh();
  let r;
  assert.doesNotThrow(() => {
    r = saveEvidence({
      projectDir: proj,
      repo: R,
      issue: 7,
      kind: "attempt",
      file: src,
      now: NOW,
      writeFile: diskFull,
    });
  });
  assert.match(
    String(/** @type {any} */ (r)?.error),
    /could not be written \(ENOSPC.*Free disk space/,
  );
  assert.equal(existsSync(path.join(proj, ".xenomoon")), false, "no partial file, no new folder");
  const kept = fresh();
  mkdirSync(path.join(kept, ".xenomoon", "evidence", "o__r", "6"), { recursive: true });
  put(path.join(kept, ".xenomoon", "evidence", "o__r", "6"), "kept.txt", "kept");
  const k = saveEvidence({
    projectDir: kept,
    repo: R,
    issue: 7,
    kind: "attempt",
    file: src,
    now: NOW,
    writeFile: diskFull,
  });
  assert.ok("error" in k);
  assert.deepEqual(
    list(path.join(kept, ".xenomoon", "evidence", "o__r")),
    ["6"],
    "a folder that was there stays",
  );
  assert.deepEqual(list(path.join(kept, ".xenomoon", "evidence", "o__r", "6")), ["kept.txt"]);
});
