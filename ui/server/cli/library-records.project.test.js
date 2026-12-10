// Records CLI `--project <dir> --audience client|internal` (#76): a project record written from a
// terminal exactly as the session tool writes it. Each test spawns the CLI on temp folders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { cli, lib } from "./library-records-test-support.js";

/** `new decisions <slug>` with a complete body, into the project folder. @param {string} slug @param {string[]} more */
const newArgs = (slug, more) => [
  "new",
  "decisions",
  slug,
  "--description",
  `Use ${slug}.`,
  "--why",
  `${slug} is faster.`,
  "--by",
  "human:test",
  ...more,
];

/** A project folder in a git repo whose .gitignore has `.claude/library/`. */
function gitProject() {
  const dir = lib();
  execFileSync("git", ["init", "-q"], { cwd: dir });
  writeFileSync(path.join(dir, ".gitignore"), ".claude/library/\n");
  return dir;
}

test("--audience client writes a complete record into the project's docs/library", () => {
  const project = lib();
  const why = path.join(lib(), "why.md");
  writeFileSync(why, "Line one.\nLine two.\n");
  const r = cli(null, [
    ...newArgs("a", ["--project", project, "--audience", "client"]).filter((a) => a !== "--why"),
    "--why-file",
    why,
  ]);
  assert.equal(r.code, 0, r.err);
  const text = readFileSync(path.join(project, "docs/library/decisions/a.md"), "utf8");
  assert.match(text, /\nx-xenomoon-audience: client\n/);
  assert.match(text, /## Why\n\nLine one\.\nLine two\.\n/);
});

test("--change names the folder a client record goes to", () => {
  const [project, change] = [lib(), lib()];
  const r = cli(
    null,
    newArgs("a", ["--project", project, "--change", change, "--audience", "client"]),
  );
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(change, "docs/library/decisions/a.md")));
  assert.ok(!existsSync(path.join(project, "docs")));
});

test("--audience internal writes into .claude/library where git ignores it; search finds it", () => {
  const project = gitProject();
  const r = cli(null, newArgs("b", ["--project", project, "--audience", "internal"]));
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(path.join(project, ".claude/library/decisions/b.md")));
  const s = cli(null, ["search", "--text", "use b", "--project", project]);
  assert.equal(s.code, 0, s.err);
  assert.match(s.out, /decisions\/b \(draft\)/);
});

test("an internal record is refused where the repo tracks .claude/library, nothing written", () => {
  const project = gitProject();
  mkdirSync(path.join(project, ".claude/library"), { recursive: true });
  writeFileSync(path.join(project, ".claude/library/project.md"), "# P\n");
  execFileSync("git", ["add", "-f", ".claude/library/project.md"], { cwd: project });
  const r = cli(null, newArgs("b", ["--project", project, "--audience", "internal"]));
  assert.equal(r.code, 1);
  assert.match(r.err, /^✗ internal records are not written: git would deliver/);
  assert.ok(!existsSync(path.join(project, ".claude/library/decisions")));
});

test("a write with --project and no --audience is refused, nothing written", () => {
  const project = lib();
  const r = cli(null, newArgs("a", ["--project", project]));
  assert.equal(r.code, 1);
  assert.match(r.err, /^✗ `audience` is required/);
  assert.ok(!existsSync(path.join(project, "docs")));
});

test("--project together with --root is refused", () => {
  const [project, root] = [lib(), lib()];
  const r = cli(root, newArgs("a", ["--project", project, "--audience", "client"]));
  assert.equal(r.code, 1);
  assert.match(r.err, /^✗ --project and --root each name the library/);
  assert.ok(!existsSync(path.join(project, "docs")) && !existsSync(path.join(root, "decisions")));
});
