// "Exactly one child" is exact (#140): what onlyChild, codeChild, codeFolder and the GitHub
// context's codeDir answer for each manifest shape at each cwd. The only child is used from outside
// it only when it exists, sits inside the parent (real path) and holds its own `.git`; else
// codeFolder stops, naming the manifest, the child and the check. Folders are made; nothing runs git.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { findWorkspace, onlyChild, codeChild } from "./workspace.js";
import { resolveGithubContext } from "./github-context.js";
import { codeFolder } from "../server/cli/issuekit-lib.js";

const entry = (/** @type {string} */ p) => ({ name: path.basename(p), path: p, remote: `git@github.com:acme-co/${path.basename(p)}.git` }); // prettier-ignore
const NONE = () => null;

/** One parent per manifest shape. `make(root)` builds the folders and returns the manifest text;
 * `child` is the child folder (relative to the parent) the cwd cells use. */
const SHAPES =
  /** @type {Record<string, { child: string, make: (root: string, outside: string) => string }>} */ ({
    "no children key": { child: "acme-api", make: () => JSON.stringify({ version: 1 }) },
    "empty list": { child: "acme-api", make: () => JSON.stringify({ version: 1, repos: [] }) },
    "one child": { child: "acme-api", make: () => JSON.stringify({ version: 1, repos: [entry("acme-api")] }) }, // prettier-ignore
    "one child listed twice": { child: "acme-api", make: () => JSON.stringify({ version: 1, repos: [entry("acme-api"), entry("acme-api")] }) }, // prettier-ignore
    "two children": { child: "acme-api", make: () => JSON.stringify({ version: 1, repos: [entry("acme-api"), entry("acme-web")] }) }, // prettier-ignore
    "child folder missing": { child: "acme-api", make: () => JSON.stringify({ version: 1, repos: [entry("gone")] }) }, // prettier-ignore
    "child not a git repo": { child: "acme-api", make: () => JSON.stringify({ version: 1, repos: [entry("acme-api")] }) }, // prettier-ignore
    "child given as an absolute path": { child: "acme-api", make: (_r, outside) => JSON.stringify({ version: 1, repos: [{ ...entry("acme-api"), path: outside }] }) }, // prettier-ignore
    "child is a symlink": { child: "acme-api", make: () => JSON.stringify({ version: 1, repos: [entry("acme-api")] }) }, // prettier-ignore
    "child is a symlink inside the parent": { child: "acme-api", make: () => JSON.stringify({ version: 1, repos: [entry("acme-api")] }) }, // prettier-ignore
    "child nested two levels down": { child: "a/acme-api", make: () => JSON.stringify({ version: 1, repos: [{ ...entry("acme-api"), path: "a/acme-api" }] }) }, // prettier-ignore
  });

/** Build the parent of shape `name`; returns its real path and the outside folder.
 * @param {string} name */
function build(name) {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "ws-cells-")));
  const outside = realpathSync(mkdtempSync(path.join(tmpdir(), "ws-cells-out-")));
  const shape = /** @type {NonNullable<(typeof SHAPES)[string]>} */ (SHAPES[name]);
  mkdirSync(path.join(root, ".xenomoon"));
  mkdirSync(path.join(root, "docs"));
  writeFileSync(path.join(root, ".xenomoon", "workspace.json"), shape.make(root, outside));
  mkdirSync(path.join(root, "docs", "deeper"), { recursive: true });
  // Every child folder is a git work tree (its own `.git`) but in "child not a git repo".
  if (name === "child is a symlink") {
    mkdirSync(path.join(outside, "sub"));
    mkdirSync(path.join(outside, ".git"));
    symlinkSync(outside, path.join(root, "acme-api"));
  } else if (name === "child is a symlink inside the parent") {
    mkdirSync(path.join(root, "real-api", "sub"), { recursive: true });
    mkdirSync(path.join(root, "real-api", ".git"));
    symlinkSync(path.join(root, "real-api"), path.join(root, "acme-api"));
  } else if (name !== "child folder missing") {
    mkdirSync(path.join(root, shape.child, "sub"), { recursive: true });
    if (name !== "child not a git repo") mkdirSync(path.join(root, shape.child, ".git"));
    if (name === "two children") mkdirSync(path.join(root, "acme-web"));
  }
  return { root, outside };
}

/** What the four resolvers answer at `cwd`, paths relative to `root` ("." = the parent), or the
 * first line of the throw. @param {string} root @param {string} outside @param {string} cwd */
function cell(root, outside, cwd) {
  const rel = (/** @type {string | null | undefined} */ p) => {
    if (!p) return "none";
    const r = path.relative(root, p);
    return r.startsWith("..") ? `OUTSIDE:${path.relative(outside, p) || "."}` : r || ".";
  };
  try {
    const ws = findWorkspace(cwd);
    const ctx = resolveGithubContext(cwd, { config: NONE, remoteRepo: NONE });
    return [
      ws ? rel(onlyChild(ws)?.dir) : "no workspace",
      ws ? rel(codeChild(ws, cwd)?.dir) : "no workspace",
      rel(codeFolder(cwd)),
      rel(ctx.codeDir),
    ].join(" | ");
  } catch (e) {
    const lines = String(/** @type {Error} */ (e).message)
      .replaceAll(root, "<root>")
      .replaceAll(outside, "<outside>")
      .split("\n");
    return `throws: ${lines.map((l) => l.trim()).join(" ")}`;
  }
}

const CWDS = /** @type {const} */ ({
  parent: () => "",
  "parent subfolder": () => "docs/deeper",
  "in the child": (/** @type {string} */ c) => c,
  "child subfolder": (/** @type {string} */ c) => `${c}/sub`,
});

/** The four answers at each cwd, in CWDS order: onlyChild | codeChild | codeFolder | context codeDir.
 * @param {string} name */
function cellsOf(name) {
  const { root, outside } = build(name);
  try {
    const child = /** @type {NonNullable<(typeof SHAPES)[string]>} */ (SHAPES[name]).child;
    return Object.values(CWDS).map((f) => cell(root, outside, path.join(root, f(child))));
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
}

const BAD = "throws: workspace manifest <root>/.xenomoon/workspace.json is invalid:";
const same = (/** @type {string} */ v) => [v, v, v, v];
/** codeFolder's stop for a child that fails a check. @param {string} what */
const stop = (what) => `throws: workspace manifest <root>/.xenomoon/workspace.json lists one child, ${what}. The verb stops: fix that entry's "path" or clone the repo there, or run the verb inside the repo.`; // prettier-ignore
/** The four answers per cwd (parent, parent subfolder, in the child, child subfolder): onlyChild |
 * codeChild | codeFolder | context codeDir, relative to the parent. A shape the manifest check
 * rejects throws at all four cwds (the verb stops, naming the file).
 * @type {Record<string, string[]>} */
const EXPECT = {
  "no children key": same(`${BAD} - repos must be a non-empty array`),
  "empty list": same(`${BAD} - repos must be a non-empty array`),
  // A cwd in the parent but in no child (`docs/deeper`, a notes folder) acts in the only child.
  "one child": [...same("acme-api | acme-api | acme-api | acme-api").slice(0, 3), "acme-api | acme-api | acme-api/sub | acme-api"], // prettier-ignore
  "one child listed twice": same(`${BAD} - repos[1].name "acme-api" is a duplicate - repos[1].path "acme-api" overlaps "acme-api"`), // prettier-ignore
  // Two children: no code child at the parent, the cwd itself is the folder; inside a child, that child.
  "two children": ["none | none | . | none", "none | none | docs/deeper | none", "none | acme-api | acme-api | acme-api", "none | acme-api | acme-api/sub | acme-api"], // prettier-ignore
  // The only child fails a check: codeFolder stops wherever it would move into it, naming the check.
  "child folder missing": same(stop('"gone" (<root>/gone), and that folder does not exist')),
  "child not a git repo": [...same(stop('"acme-api" (<root>/acme-api), and it is not the top of a git work tree (no .git of its own)')).slice(0, 2), "acme-api | acme-api | acme-api | acme-api", "acme-api | acme-api | acme-api/sub | acme-api"], // prettier-ignore
  "child given as an absolute path": same(`${BAD} - repos[0].path "<outside>" must be a relative path inside the parent folder`), // prettier-ignore
  // A link out of the parent is refused at the parent. A cwd already inside it (a shell that went
  // through the link) is outside the workspace for node, which sees only the real path: no workspace.
  "child is a symlink": [...same(stop('"acme-api" (<root>/acme-api), and its real path <outside> is outside the workspace <root>')).slice(0, 2), "acme-api | acme-api | acme-api | OUTSIDE:.", "acme-api | acme-api | acme-api/sub | OUTSIDE:sub"], // prettier-ignore
  // A link to a folder inside the parent is the child: every answer, the context's included, as for a folder.
  "child is a symlink inside the parent": [...same("acme-api | acme-api | acme-api | acme-api").slice(0, 3), "acme-api | acme-api | acme-api/sub | acme-api"], // prettier-ignore
  "child nested two levels down": [...same("a/acme-api | a/acme-api | a/acme-api | a/acme-api").slice(0, 3), "a/acme-api | a/acme-api | a/acme-api/sub | a/acme-api"], // prettier-ignore
};

for (const name of Object.keys(SHAPES))
  test(`exactly one child, ${name}: the answer at each cwd`, () => {
    assert.deepEqual(cellsOf(name), EXPECT[name]);
  });
