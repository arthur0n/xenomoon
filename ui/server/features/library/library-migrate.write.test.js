// The all-or-nothing write of a migrated root (#76): new texts are staged in temp files and renamed
// over their targets; a failure leaves every original as it was, names a file it could not put
// back, and leaves no temp file. On a temp folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { migrateLibraryV03 } from "./library-migrate.js";
import { writeAllOrNone } from "./library-migrate.write.js";

const { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } = fs; // prettier-ignore
/** A record: frontmatter `lines` between the fences, then a fixed body. @param {string[]} lines */
const rec = (...lines) => `---\n${lines.join("\n")}\n---\n\nDecision line.\n\n## Why\n\nBecause.\n`;
const GEN = "generated: { by: human:x, at: 2026-01-01T00:00:00Z }";
const OLD = rec("type: decisions", "title: Old", "status: deprecated", GEN);
const NEW = rec("type: decisions", "title: New", "supersedes: [b-old]", GEN);

/** A temp folder with files a, b, c holding a0, b0, c0, and the writes to a1, b1, c1.
 * @param {(dir: string, writes: [string, string, string][]) => void} body */
const inFolder = (body) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "lib-v03-write-"));
  try {
    /** @type {[string, string, string][]} */
    const writes = ["a", "b", "c"].map((n) => [path.join(dir, n), `${n}1`, `${n}0`]);
    for (const [f, , o] of writes) writeFileSync(f, o);
    body(dir, writes);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
/** @param {string} dir */
const texts = (dir) =>
  readdirSync(dir).map((n) => `${n}=${readFileSync(path.join(dir, n), "utf8")}`);

test("a staging write that fails after truncating leaves every original and no temp file", () => {
  inFolder((dir, writes) => {
    let n = 0;
    const io = {
      ...fs,
      writeFileSync: (/** @type {string} */ f, /** @type {string} */ t) => {
        if (++n === 2) {
          writeFileSync(f, t.slice(0, 1));
          throw new Error("ENOSPC");
        }
        writeFileSync(f, t);
      },
    };
    const why = writeAllOrNone(writes, io);
    assert.equal(why, `${path.join(dir, "b")}: not written (ENOSPC); no file was changed`);
    assert.deepEqual(texts(dir), ["a=a0", "b=b0", "c=c0"]);
  });
});

test("a rename failure puts back the replaced files and the one attempted, names one that refuses", () => {
  inFolder((dir, writes) => {
    let n = 0;
    const io = {
      ...fs,
      renameSync: (/** @type {string} */ from, /** @type {string} */ to) => {
        if (++n === 2) {
          writeFileSync(to, "");
          throw new Error("EIO");
        }
        fs.renameSync(from, to);
      },
      writeFileSync: (/** @type {string} */ f, /** @type {string} */ t) => {
        if (t === "a0") throw new Error("EACCES");
        writeFileSync(f, t);
      },
    };
    const why = writeAllOrNone(writes, io);
    assert.equal(
      why,
      `${path.join(dir, "b")}: not written (EIO); the files replaced before it were put back, except ${path.join(dir, "a")}, which could not be put back`,
    );
    assert.deepEqual(texts(dir), ["a=a1", "b=b0", "c=c0"]);
  });
});

test("v0.3: a folder that refuses the staging write changes no record and is the root's problem", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "lib-v03-write-"));
  const dir = path.join(root, "decisions");
  try {
    mkdirSync(dir);
    writeFileSync(path.join(dir, "a-new.md"), NEW);
    writeFileSync(path.join(dir, "b-old.md"), OLD);
    chmodSync(dir, 0o555);
    const out = migrateLibraryV03(root);
    assert.equal(out.wrote, false);
    assert.match(String(out.problems[0]), /b-old\.md: not written \(.*\); no file was changed$/);
    assert.deepEqual(texts(dir), [`a-new.md=${NEW}`, `b-old.md=${OLD}`]);
  } finally {
    chmodSync(dir, 0o755);
    rmSync(root, { recursive: true, force: true });
  }
});

test("v0.3: a temp file left by a crashed run is not a record and does not stop a later run", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "lib-v03-write-"));
  const dir = path.join(root, "decisions");
  try {
    mkdirSync(dir);
    writeFileSync(path.join(dir, "a-new.md"), NEW);
    writeFileSync(path.join(dir, "b-old.md"), OLD);
    writeFileSync(path.join(dir, "b-old.md.0123456789ab.tmp"), "half");
    const out = migrateLibraryV03(root);
    assert.deepEqual(out.problems, []);
    assert.equal(out.wrote, true);
    assert.deepEqual(
      readdirSync(dir).filter((f) => f.endsWith(".tmp")),
      ["b-old.md.0123456789ab.tmp"],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a record that is a symlink refuses the whole root: nothing staged, nothing written", () => {
  inFolder((dir, writes) => {
    const target = path.join(dir, "target");
    fs.renameSync(path.join(dir, "c"), target);
    symlinkSync(target, path.join(dir, "c"));
    const why = writeAllOrNone(writes);
    assert.equal(
      why,
      `${path.join(dir, "c")}: a record that is a symlink is not rewritten: replace the link by the file, or migrate its target; no file was changed`,
    );
    assert.deepEqual(texts(dir), ["a=a0", "b=b0", "c=c0", "target=c0"]);
    assert.equal(fs.lstatSync(path.join(dir, "c")).isSymbolicLink(), true);
  });
});
