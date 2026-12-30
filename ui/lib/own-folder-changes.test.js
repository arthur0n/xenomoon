// The repo's own folder (#334): which files count, what the owner's order opens, the setup chat,
// the list of changes.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync, unlinkSync, utimesSync, writeFileSync } from "node:fs"; // prettier-ignore
import path from "node:path";
import { test } from "node:test";
import {
  chatNamed,
  closeTurn,
  closingChat,
  endSetup,
  giveBack,
  guardedChat,
  inSetup,
  isOwnFolderFile,
  listChange,
  listInstallFiles,
  listSetupChange,
  RESUME_REFUSED,
  setOwnLockWait,
  openByOrder,
  openForOrder,
  ownFolderLibrary,
  ownFolderRel,
  placeInOwnFolder,
  readOwnState,
  setupEditAsks,
  startSetupChat,
  updateOwnState,
} from "./own-folder-changes.js";
import { projectOwnFolderChangesFile, protectedStateFile } from "./project-paths.js";
import { testTempDir } from "./test-temp-dir.js";

/** A fresh project folder. */
const project = () => {
  const dir = path.join(realpathSync(testTempDir("xm-own-")), "alpha-app");
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  return dir;
};

/** The order's files, as the tool resolves them. @param {string} dir @param {string[]} rels */
const placed = (dir, rels) =>
  rels.map((r) => {
    const at = placeInOwnFolder(dir, r);
    assert.ok(at);
    return { real: at.real, rel: at.rel };
  });

test("the files of the own folder: CLAUDE.md, .claude/CLAUDE.md, README, docs text, library; never code", () => {
  for (const ok of [
    "CLAUDE.md",
    ".claude/CLAUDE.md",
    ".gitignore",
    "README.md",
    "README",
    "README.rst",
    "docs/setup.md",
    "design/a.md",
    "docs/library/decisions/x.md",
    "docs/library",
  ])
    // prettier-ignore
    assert.equal(ownFolderRel(ok), true, ok);
  for (const no of [
    "src/app.js",
    ".claude/settings.json",
    "docs/app.js",
    "package.json",
    "../CLAUDE.md",
    "lib/README.md",
    "README.js",
    "readme.sh",
    "docs/library/helper.js",
    "design/tool.py",
  ])
    // prettier-ignore
    assert.equal(ownFolderRel(no), false, no);
});

test("every change of the list holds one lock: a live holder blocks it, a stale one is taken over", () => {
  const dir = project();
  const lock = `${projectOwnFolderChangesFile(dir)}.xm-lock`;
  writeFileSync(lock, "999999");
  const add = () =>
    updateOwnState(
      dir,
      (s) => {
        listChange(s, { file: "CLAUDE.md", why: "order" });
      },
      50,
    );
  assert.equal(add(), false, "another process holds the lock");
  assert.deepEqual(readOwnState(dir).changes, []);
  const old = new Date(Date.now() - 40_000);
  utimesSync(lock, old, old);
  assert.equal(add(), true, "a lock older than 30 s is taken over");
  assert.equal(readOwnState(dir).changes.length, 1);
  assert.equal(existsSync(lock), false, "the lock is removed after the change");
});

test("below a folder an order opened, only a file the own folder allows opens: no code", () => {
  const dir = project();
  openForOrder(dir, { session: "s1", message: "t1", files: placed(dir, ["docs/library"]) });
  const at = (/** @type {string} */ f) => openByOrder({ projectDir: dir, session: "s1", filePath: path.join(dir, f) }); // prettier-ignore
  assert.equal(at("docs/library/decisions/x.md"), true);
  assert.equal(at("docs/library/helper.js"), false);
});

test("fail closed: a close, an end of setup or a list that cannot be saved opens nothing", async () => {
  const dir = project();
  setOwnLockWait(20);
  try {
    const files = placed(dir, ["CLAUDE.md"]);
    openForOrder(dir, { session: "s7", message: "t1", files });
    startSetupChat(dir, "s7");
    const lock = `${projectOwnFolderChangesFile(dir)}.xm-lock`;
    writeFileSync(lock, "999999"); // another process holds the list
    assert.equal(closeTurn(dir, "s7"), false);
    assert.equal(readOwnState(dir).open.length, 1, "the file still lists the opening");
    assert.equal(openByOrder({ projectDir: dir, session: "s7", filePath: path.join(dir, "CLAUDE.md") }), false); // prettier-ignore
    endSetup(dir);
    assert.equal(inSetup(dir, "s7"), false, "the setup ended in this process");
    assert.equal(openForOrder(dir, { session: "s8", message: "t2", files }), false, "not opened");
    assert.equal(listSetupChange(dir, path.join(dir, "README.md")), false);
    assert.equal(listInstallFiles(dir, ["CLAUDE.md"]), false);
    await assert.rejects(closingChat(dir, "s7", () => "s7", async () => 1), (e) => e instanceof Error && e.message === RESUME_REFUSED); // prettier-ignore
    unlinkSync(lock);
  } finally {
    setOwnLockWait(2_000);
  }
});

test("a refused resume takes the session's error path: reported, torn down, never an unhandled rejection", async () => {
  const dir = project();
  setOwnLockWait(20);
  const lock = `${projectOwnFolderChangesFile(dir)}.xm-lock`;
  try {
    openForOrder(dir, { session: "s6", message: "t1", files: placed(dir, ["CLAUDE.md"]) });
    writeFileSync(lock, "999999"); // the old openings cannot be closed
    /** @type {string[]} */ const seen = [];
    const done = guardedChat(dir, "s6", () => "s6", {
      body: async () => {
        seen.push("ran");
      },
      onError: (e) => seen.push(`error: ${e instanceof Error ? e.message : String(e)}`),
      onEnd: () => seen.push("torn down"),
    });
    await done; // resolves: a rejection here would fail the test
    assert.deepEqual(seen, [`error: ${RESUME_REFUSED}`, "torn down"]);
  } finally {
    setOwnLockWait(2_000);
    unlinkSync(lock);
  }
});

test("the state file is a protected state file", () => {
  const dir = project();
  assert.equal(protectedStateFile(".xenomoon/own-folder-changes.json", dir), "own-folder-changes.json"); // prettier-ignore
});

test("an order opens its files for its chat until the turn ends, once per message", () => {
  const dir = project();
  const files = placed(dir, ["CLAUDE.md", "README.md"]);
  assert.equal(openForOrder(dir, { session: "s1", message: "t1", files }), true);
  const at = (/** @type {string} */ f, session = "s1") => openByOrder({ projectDir: dir, session, filePath: path.join(dir, f) }); // prettier-ignore
  assert.equal(at("CLAUDE.md"), true);
  assert.equal(at("README.md"), true);
  assert.equal(at("src/app.js"), false, "a file the order did not name");
  assert.equal(at("CLAUDE.md", "s2"), false, "another chat");
  assert.deepEqual(readOwnState(dir).changes.map((c) => [c.file, c.why]), [["CLAUDE.md", "order"], ["README.md", "order"]]); // prettier-ignore
  assert.equal(openForOrder(dir, { session: "s1", message: "t1", files }), false, "a spent message"); // prettier-ignore
  closeTurn(dir, "s1");
  assert.equal(at("CLAUDE.md"), false, "the turn ended");
});

test("a session's end or error closes its openings; a resumed session starts with none open", async () => {
  const dir = project();
  const files = placed(dir, ["CLAUDE.md"]);
  const at = (/** @type {string} */ session) => openByOrder({ projectDir: dir, session, filePath: path.join(dir, "CLAUDE.md") }); // prettier-ignore
  openForOrder(dir, { session: "s1", message: "t1", files });
  /** @type {boolean[]} */ const seen = [];
  await closingChat(
    dir,
    "s1",
    () => "s1",
    async () => {
      seen.push(at("s1"));
    },
  );
  assert.deepEqual(seen, [false], "closed before the resumed session ran");
  await assert.rejects(
    closingChat(
      dir,
      null,
      () => "s2",
      async () => {
        openForOrder(dir, { session: "s2", message: "t2", files });
        throw new Error("the SDK failed");
      },
    ),
  );
  assert.equal(at("s2"), false, "closed when the session errored");
});

test("a change listed again before an issue took it stays one entry; after, a new one waits", () => {
  const dir = project();
  const files = placed(dir, ["CLAUDE.md"]);
  openForOrder(dir, { session: "s1", message: "t1", files });
  openForOrder(dir, { session: "s1", message: "t2", files });
  assert.equal(readOwnState(dir).changes.length, 1);
  updateOwnState(dir, (s) => Object.assign(s.changes[0] ?? {}, { issue: "12", copy: "abc" }));
  openForOrder(dir, { session: "s1", message: "t3", files });
  assert.deepEqual(
    readOwnState(dir).changes.map((c) => c.issue ?? null),
    ["12", null],
  );
  giveBack(dir, "12");
  assert.deepEqual(
    readOwnState(dir).changes.map((c) => c.issue ?? null),
    [null, null],
  );
});

test("the setup chat: named when the SDK names it; another chat ends it", () => {
  const dir = project();
  startSetupChat(dir, null);
  assert.equal(inSetup(dir, "s1"), false, "no id yet: refused");
  chatNamed(dir, "s1", true);
  assert.equal(inSetup(dir, "s1"), true);
  assert.equal(setupEditAsks({ projectDir: dir, session: "s1", filePath: "CLAUDE.md" }), true);
  assert.equal(setupEditAsks({ projectDir: dir, session: "s1", filePath: "src/a.js" }), false);
  chatNamed(dir, "s1", false); // the same chat again
  assert.equal(inSetup(dir, "s1"), true);
  chatNamed(dir, "s2", false);
  assert.equal(inSetup(dir, "s1"), false, "another chat started");
  startSetupChat(dir, "s3");
  endSetup(dir);
  assert.equal(inSetup(dir, "s3"), false);
});

test("the library: the setup chat or an order on it; several repos need the repo", () => {
  const dir = project();
  assert.equal(ownFolderLibrary(dir, "s1", undefined), null);
  startSetupChat(dir, "s1");
  const own = ownFolderLibrary(dir, "s1", undefined);
  assert.ok(own && "dir" in own);
  assert.equal(own.dir, dir);
  own.list();
  assert.deepEqual(readOwnState(dir).changes.map((c) => [c.file, c.why]), [["docs/library", "setup"]]); // prettier-ignore
  const ws = project();
  for (const r of ["x", "y"]) mkdirSync(path.join(ws, r));
  writeFileSync(path.join(ws, ".xenomoon", "workspace.json"), JSON.stringify({ version: 1, repos: [{ name: "x", path: "x" }, { name: "y", path: "y" }] })); // prettier-ignore
  startSetupChat(ws, "s1");
  const which = ownFolderLibrary(ws, "s1", undefined);
  assert.ok(which && "refused" in which);
  assert.match(which.refused, /give `repo`/);
  const y = ownFolderLibrary(ws, "s1", "y");
  assert.ok(y && "dir" in y);
  assert.equal(y.dir, path.join(ws, "y"));
});

test("the install lists its own files; a file outside the own folder does not count", () => {
  const dir = project();
  listInstallFiles(dir, [".gitignore", "CLAUDE.md"]);
  assert.deepEqual(readOwnState(dir).changes.map((c) => [c.file, c.why]), [[".gitignore", "install"], ["CLAUDE.md", "install"]]); // prettier-ignore
  assert.equal(isOwnFolderFile(dir, "/elsewhere/CLAUDE.md"), false);
});
