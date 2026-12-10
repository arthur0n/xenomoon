// settleLessons (#147): a promoted lesson now in the pack leaves the project; everything else stays.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import { tmpdir } from "node:os";
import path from "node:path";
import { createRecord } from "../library/record-ops.js";
import { CHANGED_WHY, PACK_DIFFERS_WHY, settleLessons, settleLessonsAtStart } from "./promote-lesson.settle.js"; // prettier-ignore

/** @typedef {import("./promotions-store.js").LessonPromotion} LessonPromotion */

/** @param {(t: { dir: string, pack: string, file: string, row: LessonPromotion, arrive: () => void }) => void} fn */
function withLesson(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), "xm-settle-"));
  const pack = path.join(dir, "pack-library");
  const { file } = createRecord(
    { root: path.join(dir, ".claude/library"), domainRoot: null },
    { kind: "findings", slug: "retry-limit", description: "retries back off and stop after a limit", by: "test", audience: "internal", status: "stable", sections: { why: "a retry without a limit is a storm" } }, // prettier-ignore
  );
  const sha256 = createHash("sha256").update(readFileSync(file)).digest("hex");
  const packSha256 = createHash("sha256").update("the pack copy\n").digest("hex");
  /** @type {LessonPromotion} */
  const row = { id: "p1", kind: "library", name: "findings/retry-limit", status: "promoted", at: "now", pr: "https://example.invalid/pr/1", lesson: { relPath: "findings/retry-limit.md", source: { file, audience: "internal", sha256 }, packSha256 } }; // prettier-ignore
  const arrive = () => {
    mkdirSync(path.join(pack, "findings"), { recursive: true });
    writeFileSync(path.join(pack, "findings/retry-limit.md"), "the pack copy\n");
  };
  try {
    fn({ dir, pack, file, row, arrive });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a lesson in the pack is removed from the project and its kind index rebuilt", () => {
  withLesson(({ dir, pack, file, row, arrive }) => {
    const index = path.join(path.dirname(file), "index.md");
    assert.match(readFileSync(index, "utf8"), /retry-limit\.md/);
    arrive();
    const r = settleLessons({ projectDir: dir, packLibraryDir: pack, rows: [row] });
    assert.deepEqual(r, { removed: [file], kept: [] });
    assert.equal(existsSync(file), false);
    assert.doesNotMatch(readFileSync(index, "utf8"), /retry-limit\.md/);
  });
});

test("pack file absent: the project file stays and nothing is reported", () => {
  withLesson(({ dir, pack, file, row }) => {
    const r = settleLessons({ projectDir: dir, packLibraryDir: pack, rows: [row] });
    assert.deepEqual(r, { removed: [], kept: [] });
    assert.equal(existsSync(file), true);
  });
});

test("a project file changed after the promotion is kept with the reason", () => {
  withLesson(({ dir, pack, file, row, arrive }) => {
    arrive();
    appendFileSync(file, "\nA line added later.\n");
    const r = settleLessons({ projectDir: dir, packLibraryDir: pack, rows: [row] });
    assert.deepEqual(r, { removed: [], kept: [{ file, why: CHANGED_WHY }] });
    assert.equal(existsSync(file), true);
  });
});

test("a source path outside the project's library roots is kept, never removed", () => {
  withLesson(({ dir, pack, row, arrive }) => {
    arrive();
    const outside = path.join(dir, "notes", "retry-limit.md");
    mkdirSync(path.dirname(outside), { recursive: true });
    writeFileSync(outside, "x");
    const sha256 = createHash("sha256").update("x").digest("hex");
    const bad = { ...row, lesson: { ...row.lesson, relPath: "findings/retry-limit.md", source: { file: outside, audience: "internal", sha256 } } }; // prettier-ignore
    const r = settleLessons({ projectDir: dir, packLibraryDir: pack, rows: [bad] });
    assert.equal(r.removed.length, 0);
    assert.equal(r.kept[0]?.file, outside);
    assert.match(String(r.kept[0]?.why), /outside the project's client and internal library/);
    assert.equal(existsSync(outside), true);
  });
});

test("a second run (the project file already gone) changes nothing and reports nothing", () => {
  withLesson(({ dir, pack, file, row, arrive }) => {
    arrive();
    settleLessons({ projectDir: dir, packLibraryDir: pack, rows: [row] });
    const index = readFileSync(path.join(path.dirname(file), "index.md"), "utf8");
    const r = settleLessons({ projectDir: dir, packLibraryDir: pack, rows: [row] });
    assert.deepEqual(r, { removed: [], kept: [] });
    assert.equal(readFileSync(path.join(path.dirname(file), "index.md"), "utf8"), index);
  });
});

test("the start step logs one line per removal", () => {
  withLesson(({ dir, pack, file, row, arrive }) => {
    arrive();
    /** @type {string[]} */
    const lines = [];
    const log = { log: (/** @type {string} */ s) => lines.push(s), warn: (/** @type {string} */ s) => lines.push(s) }; // prettier-ignore
    settleLessonsAtStart({ projectDir: dir, packLibraryDir: pack, readRows: () => [row], log });
    assert.deepEqual(lines, [`lessons: removed ${file} (it is in the domain pack now)`]);
  });
});

test("a throw inside the start step is logged and does not stop the start", () => {
  /** @type {string[]} */
  const warned = [];
  const log = { log: () => {}, warn: (/** @type {string} */ s) => warned.push(s) };
  const boom = () => {
    throw new Error("store unreadable");
  };
  assert.doesNotThrow(() => {
    settleLessonsAtStart({
      projectDir: "/nowhere",
      packLibraryDir: "/nowhere",
      readRows: boom,
      log,
    });
  });
  assert.match(String(warned[0]), /settle step failed \(store unreadable\)/);
});

test("a pack file that differs from the promoted text keeps the project copy with the reason", () => {
  withLesson(({ dir, pack, file, row, arrive }) => {
    arrive();
    appendFileSync(path.join(pack, "findings/retry-limit.md"), "a reviewer's line\n");
    const r = settleLessons({ projectDir: dir, packLibraryDir: pack, rows: [row] });
    assert.deepEqual(r, { removed: [], kept: [{ file, why: PACK_DIFFERS_WHY }] });
    assert.equal(existsSync(file), true);
  });
});

test("a row without the pack hash is never settled", () => {
  withLesson(({ dir, pack, file, row, arrive }) => {
    arrive();
    const old = { ...row, lesson: { relPath: "findings/retry-limit.md", source: row.lesson?.source ?? { file, audience: "internal", sha256: "" } } }; // prettier-ignore
    const r = settleLessons({ projectDir: dir, packLibraryDir: pack, rows: [old] });
    assert.deepEqual(r, { removed: [], kept: [] });
    assert.equal(existsSync(file), true);
  });
});
