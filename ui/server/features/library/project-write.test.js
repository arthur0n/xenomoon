// The checked write's undo (#76, fix rounds 1-2): a write that throws is undone too, and the undo
// touches only what the write itself recorded in its journal: never another writer's file or folder,
// even one written while the operation ran. Own writes go through safeWrite (the journaled primitive).
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { checkedWrite } from "./project-write.js";
import { amendRecord, createRecord } from "./record-ops.js";
import { undo } from "./project-write.undo.js";
import { journaled, newJournal, safeWrite } from "./safe-path.js";

const tmp = () => mkdtempSync(path.join(tmpdir(), "project-write-"));

/** A check that finds a problem after the write and runs `meanwhile` once, as another writer
 * acting between the write and its undo. @param {() => void} [meanwhile] */
function lateProblem(meanwhile = () => {}) {
  let calls = 0;
  return () => {
    calls += 1;
    if (calls === 1) return [];
    meanwhile();
    return ["a problem"];
  };
}

test("a write that throws is undone and its error rethrown", () => {
  const root = tmp();
  writeFileSync(path.join(root, "old.md"), "old\n");
  assert.throws(
    () =>
      checkedWrite(root, () => {
        safeWrite(root, path.join(root, "old.md"), "half\n");
        safeWrite(root, path.join(root, "new.md"), "new\n");
        throw new Error("boom");
      }),
    /boom/,
  );
  assert.equal(readFileSync(path.join(root, "old.md"), "utf8"), "old\n");
  assert.equal(existsSync(path.join(root, "new.md")), false);
});

test("the undo leaves a file another writer added after the write", () => {
  const root = tmp();
  const other = path.join(root, "other.md");
  const r = checkedWrite(
    root,
    () => {
      safeWrite(root, path.join(root, "mine.md"), "mine\n");
    },
    lateProblem(() => {
      writeFileSync(other, "other\n");
    }),
  );
  assert.ok("refused" in r);
  assert.equal(existsSync(path.join(root, "mine.md")), false);
  assert.equal(readFileSync(other, "utf8"), "other\n");
});

test("the undo leaves files another process created or edited while the write ran", () => {
  const root = tmp();
  const edited = path.join(root, "theirs.md");
  writeFileSync(edited, "theirs v1\n");
  const created = path.join(root, "decisions", "made-meanwhile.md");
  const r = checkedWrite(
    root,
    () => {
      safeWrite(root, path.join(root, "decisions", "mine.md"), "mine\n");
      writeFileSync(created, "another process\n"); // not through the journal: another writer
      writeFileSync(edited, "theirs v2\n");
    },
    lateProblem(),
  );
  assert.ok("refused" in r);
  assert.equal(existsSync(path.join(root, "decisions", "mine.md")), false);
  assert.equal(readFileSync(created, "utf8"), "another process\n");
  assert.equal(readFileSync(edited, "utf8"), "theirs v2\n");
});

test("a refused write puts back the index and the log it changed (both journaled)", () => {
  const root = tmp();
  const lib = { root, domainRoot: null };
  createRecord(lib, { kind: "decisions", slug: "first", description: "First.", by: "human:test" });
  const index = path.join(root, "decisions", "index.md");
  const before = readFileSync(index, "utf8");
  const r = checkedWrite(
    root,
    () => {
      createRecord(lib, { kind: "decisions", slug: "second", description: "Second.", by: "human:test" }); // prettier-ignore
      amendRecord(lib, { ref: "decisions/first", note: "a note", keepSections: true });
    },
    lateProblem(),
  );
  assert.ok("refused" in r);
  assert.equal(readFileSync(index, "utf8"), before);
  assert.equal(existsSync(path.join(root, "decisions", "log.md")), false);
  assert.equal(existsSync(path.join(root, "decisions", "second.md")), false);
});

test("a file the write wrote and someone changed after it is left as is and named", () => {
  const root = tmp();
  const mine = path.join(root, "mine.md");
  const r = checkedWrite(
    root,
    () => {
      safeWrite(root, mine, "mine\n");
    },
    lateProblem(() => {
      writeFileSync(mine, "theirs\n");
    }),
  );
  assert.ok("refused" in r);
  assert.match(r.refused, /mine\.md: changed by someone else, left as is/);
  assert.equal(readFileSync(mine, "utf8"), "theirs\n");
});

test("on a missing root the undo removes only the empty folders it made, never another's files", () => {
  const base = tmp();
  const root = path.join(base, "docs", "library");
  const theirs = path.join(base, "docs", "theirs.md");
  const r = checkedWrite(
    root,
    () => {
      safeWrite(root, path.join(root, "decisions", "x.md"), "x\n");
    },
    lateProblem(() => {
      writeFileSync(theirs, "theirs\n");
    }),
  );
  assert.ok("refused" in r);
  assert.equal(existsSync(root), false);
  assert.equal(readFileSync(theirs, "utf8"), "theirs\n");
});

test("a check that throws after the write undoes the write and rethrows", () => {
  const root = tmp();
  let calls = 0;
  const check = () => {
    if (++calls === 2) throw new Error("ENOENT: listed then gone");
    return [];
  };
  const write = () => {
    safeWrite(root, path.join(root, "new.md"), "x\n");
  };
  assert.throws(() => checkedWrite(root, write, check), /listed then gone/);
  assert.equal(existsSync(path.join(root, "new.md")), false);
});

test("an unreadable file does not stop the undo: it is named with its code, the rest put back", () => {
  const root = tmp();
  const a = path.join(root, "a.md");
  const b = path.join(root, "b.md");
  writeFileSync(a, "a0\n");
  const journal = newJournal(root);
  journaled(journal, () => {
    safeWrite(root, a, "a1\n");
    safeWrite(root, b, "b1\n");
  });
  chmodSync(b, 0o000);
  try {
    assert.deepEqual(undo(journal), [{ file: b, why: "could not be put back (EACCES)" }]);
    assert.equal(readFileSync(a, "utf8"), "a0\n");
  } finally {
    chmodSync(b, 0o644);
  }
});
