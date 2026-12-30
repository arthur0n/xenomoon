// The library tool's client record with no issue (#334): written in the repo's own folder in the
// setup chat or on the owner's order, else refused as before; several repos need the repo.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { libraryCall, runLibrary } from "./library-tool.js";
import {
  endSetup,
  openForOrder,
  ownFolderLibrary,
  placeInOwnFolder,
  readOwnState,
  startSetupChat,
} from "../../lib/own-folder-changes.js";
import { testTempDir } from "../../lib/test-temp-dir.js";

const project = () => {
  const dir = path.join(realpathSync(testTempDir("xm-lib-own-")), "alpha-app");
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  return dir;
};
const NEW = { action: /** @type {const} */ ("new"), audience: "client", kind: "decisions", slug: "use-x", description: "We use x.", why: "It is simple." }; // prettier-ignore
/** @param {string} dir @param {string} session */
const deps = (dir, session) => ({
  projectDir: dir,
  changeDirFor: () => null,
  checkRoot: () => [],
  refreshGraph: () => null,
  ownFolder: (/** @type {string | undefined} */ repo) => ownFolderLibrary(dir, session, repo),
});

test("the setup chat writes a client entry with no issue in the repo's own folder, and lists it", () => {
  const dir = project();
  startSetupChat(dir, "s1");
  const res = runLibrary(NEW, deps(dir, "s1"));
  assert.equal(res.isError, undefined, res.content[0]?.text);
  assert.ok(existsSync(path.join(dir, "docs", "library", "decisions", "use-x.md")));
  assert.deepEqual(readOwnState(dir).changes.map((c) => [c.file, c.why]), [["docs/library", "setup"]]); // prettier-ignore
});

test("the setup chat's write asks the owner's yes first: No writes nothing; an order asks no card", async () => {
  const dir = project();
  startSetupChat(dir, "s1");
  /** @type {string[]} */ const asked = [];
  const ask = (/** @type {string | null} */ answer) => ({
    askOwnFolder: async (/** @type {{ slug?: string }} */ i) => (asked.push(String(i.slug)), answer), // prettier-ignore
  });
  const no = await libraryCall(NEW, { ...deps(dir, "s1"), ...ask("The owner said no to this change.") }); // prettier-ignore
  assert.equal(no.isError, true);
  assert.match(no.content[0]?.text ?? "", /owner said no/);
  assert.equal(existsSync(path.join(dir, "docs", "library")), false);
  assert.deepEqual(readOwnState(dir).changes, []);
  const yes = await libraryCall(NEW, { ...deps(dir, "s1"), ...ask(null) });
  assert.equal(yes.isError, undefined, yes.content[0]?.text);
  assert.deepEqual(asked, ["use-x", "use-x"], "one card per write");
  // The owner's order on the library: no card.
  endSetup(dir);
  const lib = placeInOwnFolder(dir, path.join(dir, "docs", "library"));
  assert.ok(lib);
  openForOrder(dir, { session: "s2", message: "t1", files: [lib] });
  const order = await libraryCall({ ...NEW, slug: "use-y" }, { ...deps(dir, "s2"), ...ask("no") });
  assert.equal(order.isError, undefined, order.content[0]?.text);
  assert.deepEqual(asked, ["use-x", "use-x"]);
});

test("another chat, not in setup and with no order, is refused as before", () => {
  const dir = project();
  startSetupChat(dir, "s1");
  const res = runLibrary(NEW, deps(dir, "s2"));
  assert.equal(res.isError, true);
  assert.match(res.content[0]?.text ?? "", /no `issue` is given/);
  assert.equal(existsSync(path.join(dir, "docs", "library")), false);
});
