// The `library` tool in-process on temp folders: each action, the refusals, the root check's undo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { makeLibraryTool } from "./library-tool.js";

const tmp = (/** @type {string} */ p) => mkdtempSync(path.join(tmpdir(), `library-tool-${p}-`));

/** A project folder in no git repo, a change folder for issue 7, and the tool over them.
 * @param {Partial<import("./library-tool.js").LibraryDeps>} [over] */
function setup(over = {}) {
  const projectDir = tmp("project");
  const changeDir = tmp("change");
  const deps = {
    projectDir,
    changeDirFor: (/** @type {string | number} */ n) => (n === 7 ? changeDir : null),
    by: "agent:test",
    ...over,
  };
  const t = makeLibraryTool(deps);
  /** @param {Record<string, unknown>} input */
  const call = async (input) =>
    /** @type {{ content: { text: string }[], isError?: boolean }} */ (
      await t.handler(/** @type {any} */ (input), {})
    );
  return { projectDir, changeDir, call };
}

/** @param {string} slug @param {Record<string, unknown>} [more] */
const newRec = (slug, more = {}) => ({
  action: "new",
  audience: "client",
  issue: 7,
  kind: "decisions",
  slug,
  title: `Use ${slug}`,
  description: `Use ${slug}.`,
  why: `${slug} is faster.`,
  ...more,
});

/** Every file under a folder with its bytes (as text). @param {string} root */
const files = (root) =>
  existsSync(root)
    ? Object.fromEntries(
        readdirSync(root, { recursive: true, encoding: "utf8" })
          .filter((f) => f.endsWith(".md"))
          .map((f) => [f, readFileSync(path.join(root, f), "utf8")]),
      )
    : {};

test("new writes a complete client record in the change folder and returns its path", async () => {
  const { changeDir, call } = setup();
  const r = await call(newRec("use-x"));
  assert.ok(!r.isError, r.content[0]?.text);
  assert.equal(r.content[0]?.text, "docs/library/decisions/use-x.md\naudience: client");
  const text = readFileSync(path.join(changeDir, "docs/library/decisions/use-x.md"), "utf8");
  assert.match(text, /x-xenomoon-audience: client[\s\S]*## Why\n\nuse-x is faster\.\n/);
  assert.match(
    readFileSync(path.join(changeDir, "docs/library/decisions/index.md"), "utf8"),
    /use-x/,
  );
});

test("new writes an internal record in the project folder when git does not deliver it", async () => {
  const { projectDir, call } = setup();
  const r = await call(
    newRec("use-y", { audience: "internal", issue: undefined, kind: "findings" }),
  );
  assert.ok(!r.isError, r.content[0]?.text);
  assert.equal(r.content[0]?.text, ".claude/library/findings/use-y.md\naudience: internal");
  assert.ok(existsSync(path.join(projectDir, ".claude/library/findings/use-y.md")));
});

test("amend extends the record and logs the note", async () => {
  const { changeDir, call } = setup();
  await call(newRec("use-x"));
  const r = await call({
    action: "amend",
    audience: "client",
    issue: 7,
    ref: "decisions/use-x",
    note: "now Z",
    rejected: "W",
  });
  assert.ok(!r.isError, r.content[0]?.text);
  assert.equal(r.content[0]?.text, "docs/library/decisions/use-x.md\naudience: client");
  assert.match(
    readFileSync(path.join(changeDir, "docs/library/decisions/log.md"), "utf8"),
    /use-x — now Z/,
  );
});

test("replace deprecates the old record in favour of the new one", async () => {
  const { changeDir, call } = setup();
  await call(newRec("use-x"));
  await call(newRec("use-z"));
  const r = await call({
    action: "replace",
    audience: "client",
    issue: 7,
    ref: "decisions/use-x",
    newRef: "decisions/use-z",
    keepSections: true,
  });
  assert.ok(!r.isError, r.content[0]?.text);
  assert.equal(
    r.content[0]?.text,
    "docs/library/decisions/use-x.md\ndocs/library/decisions/use-z.md\naudience: client",
  );
  assert.match(
    readFileSync(path.join(changeDir, "docs/library/decisions/use-x.md"), "utf8"),
    /superseded_by: \/decisions\/use-z\.md/,
  );
});

test("a kind outside the project library is refused, naming the three", async () => {
  const { changeDir, call } = setup();
  const r = await call(newRec("use-x", { kind: "verdicts" }));
  assert.equal(r.isError, true);
  assert.match(
    r.content[0]?.text ?? "",
    /^library refused: kind `verdicts` .*business-rules, decisions, findings$/,
  );
  assert.deepEqual(files(changeDir), {});
});

test("a call without audience is refused", async () => {
  const { changeDir, call } = setup();
  const r = await call(newRec("use-x", { audience: undefined }));
  assert.equal(r.isError, true);
  assert.match(r.content[0]?.text ?? "", /`audience` is required: `client` .* or `internal`/);
  assert.deepEqual(files(changeDir), {});
});

test("an internal record is refused where git would deliver the folder", async () => {
  const projectDir = tmp("repo");
  execFileSync("git", ["init", "-q"], { cwd: projectDir });
  const { call } = setup({ projectDir });
  const r = await call(newRec("use-x", { audience: "internal" }));
  assert.equal(r.isError, true);
  assert.match(
    r.content[0]?.text ?? "",
    /git would deliver `\.claude\/library`.*Add the line `\.claude\/library\/`/,
  );
  assert.ok(!existsSync(path.join(projectDir, ".claude")));
});

test("a client record without the issue's change folder, and no flow to hold it on, is refused", async () => {
  const { call } = setup({ readTasks: () => [], writeFlow: () => ({ error: "unused" }) });
  for (const issue of [undefined, 8]) {
    const r = await call(newRec("use-x", { issue }));
    assert.equal(r.isError, true);
    assert.match(r.content[0]?.text ?? "", /a client record is written only into its issue's change folder: give `issue`/); // prettier-ignore
  }
});

test("amend without the challenge is refused in the tool's words, not CLI flags", async () => {
  const { call } = setup();
  await call(newRec("use-x"));
  const r = await call({
    action: "amend",
    audience: "client",
    issue: 7,
    ref: "decisions/use-x",
    note: "n",
  });
  assert.equal(r.isError, true);
  assert.match(
    r.content[0]?.text ?? "",
    /give `rejected`, `consequences`, or `keepSections: true`/,
  );
  assert.doesNotMatch(r.content[0]?.text ?? "", /--/);
});

/** A root check that finds nothing before the write and one problem after it. */
const failsAfter = () => {
  let n = 0;
  return () => (n++ === 0 ? [] : ["decisions/use-x.md: planted problem"]);
};

test("a write that adds a root problem is undone byte for byte, index and log included", async () => {
  const { changeDir, call } = setup();
  await call(newRec("use-x"));
  const before = files(changeDir);
  const { call: checked } = setup({ changeDirFor: () => changeDir, checkRoot: failsAfter() });
  const r = await checked({
    action: "amend",
    audience: "client",
    issue: 7,
    ref: "decisions/use-x",
    note: "n",
    rejected: "W",
  });
  assert.equal(r.isError, true);
  assert.match(r.content[0]?.text ?? "", /was undone:\n {2}decisions\/use-x\.md: planted problem$/);
  assert.deepEqual(files(changeDir), before);
});

test("an undone new record on a missing root leaves no folder behind", async () => {
  const { changeDir, call } = setup({ checkRoot: failsAfter() });
  const r = await call(newRec("use-x"));
  assert.equal(r.isError, true);
  assert.deepEqual(readdirSync(changeDir), []);
});

test("a problem already in the root does not undo a new write", async () => {
  const { changeDir, call } = setup();
  await call(newRec("use-x"));
  mkdirSync(path.join(changeDir, "docs/library/findings"), { recursive: true });
  writeFileSync(path.join(changeDir, "docs/library/findings/bad.md"), "no frontmatter\n");
  const r = await call(newRec("use-z"));
  assert.ok(!r.isError, r.content[0]?.text);
  assert.ok(existsSync(path.join(changeDir, "docs/library/decisions/use-z.md")));
});

test("a client write refreshes the graph of the folder it was written in and shows the line", async () => {
  /** @type {string[]} */
  const dirs = [];
  const { changeDir, call } = setup({
    refreshGraph: (dir) => (dirs.push(dir), "graph: refresh started (graphify update .)"),
  });
  const r = await call(newRec("use-x"));
  assert.deepEqual(dirs, [changeDir]);
  assert.equal(
    r.content[0]?.text,
    "docs/library/decisions/use-x.md\naudience: client\ngraph: refresh started (graphify update .)",
  );
});

test("an internal write refreshes no graph", async () => {
  /** @type {string[]} */
  const dirs = [];
  const { call } = setup({ refreshGraph: (dir) => (dirs.push(dir), "x") });
  const r = await call(newRec("use-y", { audience: "internal", issue: undefined }));
  assert.ok(!r.isError, r.content[0]?.text);
  assert.deepEqual(dirs, []);
});

test("a refresh that throws is reported in the success result and the record stays", async () => {
  const { changeDir, call } = setup({
    refreshGraph: () => {
      throw new Error("spawn graphify ENOENT");
    },
  });
  const r = await call(newRec("use-x"));
  assert.equal(r.isError, undefined);
  assert.equal(
    r.content[0]?.text.split("\n").at(-1),
    "graph: refresh failed (the record is written): spawn graphify ENOENT",
  );
  assert.ok(existsSync(path.join(changeDir, "docs/library/decisions/use-x.md")));
});

test("new refuses status deprecated", async () => {
  const { changeDir, call } = setup();
  const r = await call(newRec("use-x", { status: "deprecated" }));
  assert.equal(r.content[0]?.text, "library refused: `new` takes status `draft` or `stable`");
  assert.deepEqual(files(changeDir), {});
});
