// migrateLibraryV03 (#76) cut between two renames: the old record gains `superseded_by` before the
// new one loses `supersedes`, so the link survives the cut and a rerun finishes the root.
import { test } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"; // prettier-ignore
import os from "node:os";
import path from "node:path";
import { migrateLibraryV03 } from "./library-migrate.js";

const rec = (/** @type {string[]} */ ...lines) => `---\n${lines.join("\n")}\n---\n\nDecision line.\n\n## Why\n\nBecause.\n`; // prettier-ignore
const GEN = "generated: { by: human:x, at: 2026-01-01T00:00:00Z }";

test("v0.3: a write cut after the first rename keeps a chain's links and a rerun completes it", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "lib-v03-order-"));
  const dir = path.join(root, "decisions");
  mkdirSync(dir);
  // a-new supersedes b-mid supersedes c-old: read order a, b, c is the reverse of the safe order
  writeFileSync(path.join(dir, "a-new.md"), rec("type: decisions", "supersedes: [b-mid]", GEN));
  writeFileSync(path.join(dir, "b-mid.md"), rec("type: decisions", "supersedes: [c-old]", GEN));
  writeFileSync(path.join(dir, "c-old.md"), rec("type: decisions", GEN));
  let renames = 0;
  let killed = false;
  const io = {
    lstatSync,
    rmSync,
    renameSync: (/** @type {string} */ from, /** @type {string} */ to) => {
      if (renames++ === 1) {
        killed = true; // the process dies here: nothing after this rename happens
        throw new Error("killed");
      }
      renameSync(from, to);
    },
    writeFileSync: (/** @type {string} */ f, /** @type {string} */ t) => {
      if (killed) throw new Error("killed"); // no put-back either
      writeFileSync(f, t);
    },
  };
  try {
    assert.equal(migrateLibraryV03(root, { io }).wrote, false);
    const read = (/** @type {string} */ f) => readFileSync(path.join(dir, f), "utf8");
    assert.match(read("c-old.md"), /^superseded_by: \/decisions\/b-mid\.md$/m);
    assert.match(read("b-mid.md"), /^supersedes: \[c-old\]$/m);
    const again = migrateLibraryV03(root);
    assert.deepEqual(again.problems, []);
    assert.match(read("c-old.md"), /^superseded_by: \/decisions\/b-mid\.md$/m);
    assert.match(read("b-mid.md"), /^superseded_by: \/decisions\/a-new\.md$/m);
    assert.doesNotMatch(read("b-mid.md") + read("a-new.md"), /supersedes/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
