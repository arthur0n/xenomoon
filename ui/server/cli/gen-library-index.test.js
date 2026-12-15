// The library index check also reads the repo's own docs/library when it exists (#199).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { defaultRoots } from "../features/library/library-io.js";
import { indexRoots, runIndex } from "./gen-library-index.js";
import { cli } from "./library-records-test-support.js";

/** A temp repo with no library at all; removed after the test. @param {import("node:test").TestContext} t */
function repo(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "gen-library-index-"));
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  t.mock.method(console, "log", () => {});
  t.mock.method(console, "error", () => {});
  return dir;
}

test("no docs/library: the roots are the shipped ones and the check passes as today", (t) => {
  const dir = repo(t);
  assert.deepEqual(indexRoots([], dir), defaultRoots(dir));
  assert.equal(runIndex([], dir), 0);
});

test("a broken record under docs/library/findings fails the check, also with --write", (t) => {
  const dir = repo(t);
  const kind = path.join(dir, "docs", "library", "findings");
  mkdirSync(kind, { recursive: true });
  writeFileSync(path.join(kind, "index.md"), "# findings — index\n");
  writeFileSync(path.join(kind, "broken.md"), "no frontmatter here\n");
  assert.equal(runIndex([], dir), 1);
  assert.equal(runIndex(["--write"], dir), 1);
});

test("a valid record under docs/library/findings passes the check", (t) => {
  const dir = repo(t);
  const root = path.join(dir, "docs", "library");
  const r = cli(root, [
    "new",
    "findings",
    "ok-one",
    "--description",
    "A valid finding.",
    "--why",
    "Checked.",
    "--by",
    "human:test",
  ]);
  assert.equal(r.code, 0, r.err);
  assert.ok(indexRoots([], dir).includes(root));
  assert.equal(runIndex([], dir), 0);
});
