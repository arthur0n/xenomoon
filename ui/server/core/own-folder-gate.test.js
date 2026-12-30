// The permission layer for a file of the repo's own folder (#334): an order's file is written with
// no card, by the main session too; in the setup chat each change asks the owner's yes.
import assert from "node:assert/strict";
import { mkdirSync, realpathSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { ownFolderGate, SETUP_EDIT_REASON } from "./own-folder-gate.js";
import { endSetup, openForOrder, placeInOwnFolder, readOwnState, startSetupChat } from "../../lib/own-folder-changes.js"; // prettier-ignore
import { testTempDir } from "../../lib/test-temp-dir.js";

const project = () => {
  const dir = path.join(realpathSync(testTempDir("xm-own-gate-")), "alpha-app");
  mkdirSync(path.join(dir, ".xenomoon"), { recursive: true });
  return dir;
};

/** The gate on an edit of `file`, with a card that answers `reply` (null: never asked).
 * @param {string} dir @param {string} file @param {{ allow?: boolean } | null} reply @param {string} [session] */
async function gate(dir, file, reply, session = "s1") {
  /** @type {unknown[]} */ const cards = [];
  const res = await ownFolderGate({
    projectDir: dir,
    session,
    toolName: "Edit",
    input: { file_path: path.join(dir, file) },
    agent: "main",
    waitFor: async (_kind, card) => {
      cards.push(card);
      if (!reply) throw new Error("no card expected");
      return /** @type {any} */ (reply);
    },
    log: () => {},
  });
  return { res, cards };
}

test("a file the owner's order opened: allowed with no card, for the main session too", async () => {
  const dir = project();
  const at = placeInOwnFolder(dir, "CLAUDE.md");
  assert.ok(at);
  openForOrder(dir, { session: "s1", message: "t1", files: [{ real: at.real, rel: at.rel }] });
  const { res, cards } = await gate(dir, "CLAUDE.md", null);
  assert.equal(res?.behavior, "allow");
  assert.equal(cards.length, 0);
  assert.equal((await gate(dir, "CLAUDE.md", null, "s2")).res, null, "another chat: not this rule"); // prettier-ignore
});

test("setup: Yes writes and lists the change; No refuses; after setup the rule says nothing", async () => {
  const dir = project();
  startSetupChat(dir, "s1");
  const yes = await gate(dir, "CLAUDE.md", { allow: true });
  assert.equal(yes.res?.behavior, "allow");
  assert.equal(/** @type {any} */ (yes.cards[0]).reason, SETUP_EDIT_REASON);
  assert.deepEqual(readOwnState(dir).changes.map((c) => [c.file, c.why]), [["CLAUDE.md", "setup"]]); // prettier-ignore
  const no = await gate(dir, ".gitignore", { allow: false });
  assert.equal(no.res?.behavior, "deny");
  assert.equal(readOwnState(dir).changes.length, 1, "a No lists nothing");
  assert.equal((await gate(dir, "src/app.js", null)).res, null, "code: not this rule");
  endSetup(dir);
  assert.equal((await gate(dir, "CLAUDE.md", null)).res, null, "after setup");
});
