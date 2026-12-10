// Library writes never follow a symlink out of the library (#76, fix round 1): a symlinked kind
// folder or record file is refused, naming it; a root under a symlinked parent is written normally.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { RecordRefusal, amendRecord, createRecord } from "./record-ops.js";
import { journaled, newJournal, writeRecorded } from "./safe-path.js";

const { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } = fs; // prettier-ignore

const tmp = () => mkdtempSync(path.join(tmpdir(), "safe-path-"));
const REC = { kind: "decisions", slug: "use-x", description: "Use x.", by: "human:test" };

test("a record write through a symlinked kind folder is refused and nothing lands outside", () => {
  const root = tmp();
  const outside = tmp();
  symlinkSync(outside, path.join(root, "decisions"));
  assert.throws(
    () => createRecord({ root, domainRoot: null }, REC),
    (e) => e instanceof RecordRefusal && /decisions is a symlink/.test(e.message),
  );
  assert.deepEqual(readdirSync(outside), []);
});

test("an amend of a record file that is a symlink is refused and the target is untouched", () => {
  const root = tmp();
  createRecord({ root, domainRoot: null }, { ...REC, slug: "real" });
  const target = path.join(tmp(), "target.md");
  writeFileSync(target, readFileSync(path.join(root, "decisions", "real.md")));
  const before = readFileSync(target, "utf8");
  symlinkSync(target, path.join(root, "decisions", "linked.md"));
  assert.throws(
    () => amendRecord({ root, domainRoot: null }, { ref: "decisions/linked", note: "n", keepSections: true }), // prettier-ignore
    (e) => e instanceof RecordRefusal && /linked\.md is a symlink/.test(e.message),
  );
  assert.equal(readFileSync(target, "utf8"), before);
});

test("a root reached through a symlinked parent is written normally", () => {
  const real = tmp();
  const link = path.join(tmp(), "home");
  symlinkSync(real, link);
  mkdirSync(path.join(real, "lib"));
  const { file } = createRecord({ root: path.join(link, "lib"), domainRoot: null }, REC);
  assert.match(readFileSync(file, "utf8"), /^---\ntype: decisions/);
  assert.ok(readdirSync(path.join(real, "lib", "decisions")).includes("use-x.md"));
});

test("the write itself refuses a final component that became a symlink after the path check", () => {
  const root = tmp();
  const target = path.join(tmp(), "target.md");
  writeFileSync(target, "outside\n");
  const file = path.join(root, "swapped.md");
  symlinkSync(target, file); // as if swapped in between refuseUnsafe and the write
  assert.throws(
    () => {
      writeRecorded(file, "x\n");
    },
    (e) => e instanceof RecordRefusal && /swapped\.md is a symlink/.test(e.message),
  );
  assert.equal(readFileSync(target, "utf8"), "outside\n");
});

/** fs functions whose first write to an open file writes one byte, then fails with ENOSPC. */
function noSpace() {
  let failed = false;
  return {
    ...fs,
    /** @param {number | string} f @param {string | Buffer} d */
    writeFileSync: (f, d) => {
      if (typeof f !== "number" || failed) {
        writeFileSync(f, d);
        return;
      }
      failed = true;
      writeFileSync(f, String(d).slice(0, 1));
      throw Object.assign(new Error("ENOSPC: no space left on device"), { code: "ENOSPC" });
    },
  };
}

test("a write that fails after truncating puts the original bytes back and rethrows", () => {
  const root = tmp();
  const file = path.join(root, "rec.md");
  writeFileSync(file, "original\n");
  const journal = newJournal(root);
  assert.throws(() => {
    journaled(journal, () => {
      writeRecorded(file, "new text\n", noSpace());
    });
  }, /ENOSPC/);
  assert.equal(readFileSync(file, "utf8"), "original\n");
  assert.deepEqual(readdirSync(root), ["rec.md"]);
  assert.equal(journal.files.get(file)?.before?.toString(), "original\n");
});

test("a failed write of a new file leaves no file", () => {
  const root = tmp();
  const file = path.join(root, "new.md");
  assert.throws(() => {
    writeRecorded(file, "new text\n", noSpace());
  }, /ENOSPC/);
  assert.equal(existsSync(file), false);
});
