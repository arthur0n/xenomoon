// node:test coverage for run-file.js — the shared "park the full text, return its path" writer.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const TMP = mkdtempSync(path.join(tmpdir(), "xeno-runfile-"));
process.env.XENOMOON_DOMAIN = "webapp";
process.env.GAME_DIR = TMP;
const { writeRunFile } = await import("./run-file.js");

test("writes <project>/.xenomoon/<folder>/<ISO timestamp>-<name>.md, newline-terminated", () => {
  const file = writeRunFile("codex", "audit", "full review");
  assert.equal(path.dirname(file), path.join(TMP, ".xenomoon", "codex"));
  assert.match(path.basename(file), /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-audit\.md$/);
  assert.equal(readFileSync(file, "utf8"), "full review\n");
  assert.equal(readFileSync(writeRunFile("codex", "x", "a\n"), "utf8"), "a\n");
});

test("refuses a folder or name that would leave .xenomoon/", () => {
  /** @type {[string, string][]} */
  const bad = [
    ["..", "a"],
    ["a/b", "a"],
    ["codex", "../../escape"],
    ["codex", "a\\b"],
  ];
  for (const [folder, name] of bad)
    assert.throws(() => writeRunFile(folder, name, "t"), /path separator or "\.\."/);
  assert.ok(!existsSync(path.join(TMP, "escape.md")));
  assert.deepEqual(readdirSync(TMP).sort(), [".xenomoon"]);
});

test("a failed write throws, as the codex writer always did", () => {
  const project = mkdtempSync(path.join(tmpdir(), "xeno-runfile-bad-"));
  writeFileSync(path.join(project, ".xenomoon"), "not a folder");
  assert.throws(() => writeRunFile("codex", "audit", "t", project), { code: "ENOTDIR" });
});

test("never overwrites: a second write in the same millisecond gets -2, the first keeps its text", () => {
  const project = mkdtempSync(path.join(tmpdir(), "xeno-runfile-same-"));
  const at = () => new Date("2026-12-04T10:00:00.000Z");
  const a = writeRunFile("codex", "audit", "first", project, at);
  const b = writeRunFile("codex", "audit", "second", project, at);
  assert.equal(path.basename(a), "2026-12-04T10-00-00-000Z-audit.md");
  assert.equal(path.basename(b), "2026-12-04T10-00-00-000Z-audit-2.md");
  assert.equal(readFileSync(a, "utf8"), "first\n");
  assert.equal(readFileSync(b, "utf8"), "second\n");
  rmSync(project, { recursive: true, force: true });
});

test("refuses a folder whose symlinked .xenomoon leads outside the project; writes nothing", () => {
  const project = mkdtempSync(path.join(tmpdir(), "xeno-runfile-link-"));
  const away = mkdtempSync(path.join(tmpdir(), "xeno-runfile-away-"));
  symlinkSync(away, path.join(project, ".xenomoon"));
  mkdirSync(path.join(away, "codex"));
  assert.throws(() => writeRunFile("codex", "audit", "t", project), /resolves outside the project/);
  assert.deepEqual(readdirSync(path.join(away, "codex")), []);
  rmSync(project, { recursive: true, force: true });
  rmSync(away, { recursive: true, force: true });
});

test("a symlinked .xenomoon to an outside folder without the child: nothing is created there", () => {
  const project = mkdtempSync(path.join(tmpdir(), "xeno-runfile-link2-"));
  const away = mkdtempSync(path.join(tmpdir(), "xeno-runfile-away2-"));
  symlinkSync(away, path.join(project, ".xenomoon"));
  assert.throws(() => writeRunFile("research", "a", "t", project), /resolves outside the project/);
  assert.deepEqual(readdirSync(away), []);
  rmSync(project, { recursive: true, force: true });
  rmSync(away, { recursive: true, force: true });
});
