// #339: the project's chat folders come from the installed SDK, for every path; both settings move
// them. Names written out in full; no test touches the real ~/.claude.
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { testTempDir } from "../../lib/test-temp-dir.js";
import { chatBase, chatFolders, chatIds, folderNames, sdkFolderName } from "./chat-folder.js";

const KEYS = ["CLAUDE_CONFIG_DIR", "CLAUDE_CODE_PROJECT_DIR_NAME", "HOME"];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

/** A temp config folder, set as CLAUDE_CONFIG_DIR. */
function useConfig() {
  const cfg = realpathSync(testTempDir("chat-cfg-"));
  process.env.CLAUDE_CONFIG_DIR = cfg;
  delete process.env.CLAUDE_CODE_PROJECT_DIR_NAME;
  return cfg;
}

test("the SDK's name: an underscore and a space become -, as Claude Code writes it", () => {
  assert.equal(sdkFolderName("/no-such-root/my_app one.two"), "-no-such-root-my-app-one-two");
});

test("the SDK's name for a path over 200 characters: cut and a hash", () => {
  const long = sdkFolderName(`/no-such-root/${"a".repeat(210)}`);
  assert.equal(long, `-no-such-root-${"a".repeat(186)}-5x0pss`);
  assert.equal(sdkFolderName(`/no-such-root/${"a".repeat(186)}`), `-no-such-root-${"a".repeat(186)}`); // prettier-ignore
});

test("a symlink and its target give the same folder", () => {
  useConfig();
  const root = realpathSync(testTempDir("chat-link-"));
  const real = path.join(root, "alpha_site real");
  mkdirSync(real);
  const link = path.join(root, "alpha-link");
  symlinkSync(real, link);
  assert.deepEqual(chatFolders(link), chatFolders(real));
  assert.ok(chatFolders(link)[0]?.endsWith("-alpha-site-real"), chatFolders(link)[0]);
});

test("CLAUDE_CONFIG_DIR absolute: the folders sit under it", () => {
  const cfg = useConfig();
  assert.deepEqual(
    chatFolders("/no-such-root/alpha_site", () => "-n-alpha-site"),
    [path.join(cfg, "projects", "-n-alpha-site")],
  );
});

test("CLAUDE_CONFIG_DIR relative: from the project's real folder", () => {
  const root = realpathSync(testTempDir("chat-rel-"));
  const real = path.join(root, "alpha-app");
  mkdirSync(real);
  symlinkSync(real, path.join(root, "link"));
  const elsewhere = realpathSync(testTempDir("chat-rel-other-"));
  symlinkSync(real, path.join(elsewhere, "link"));
  process.env.CLAUDE_CONFIG_DIR = "../cfg";
  assert.equal(chatBase(path.join(elsewhere, "link")), path.join(root, "cfg"));
});

test("no CLAUDE_CONFIG_DIR: ~/.claude, from a temp home", () => {
  delete process.env.CLAUDE_CONFIG_DIR;
  const home = realpathSync(testTempDir("chat-home-"));
  process.env.HOME = home;
  assert.equal(chatBase("/no-such-root/alpha-app"), path.join(home, ".claude"));
});

test("the custom name: both folders, the custom first; the ordinary one is asked without it", () => {
  /** @param {string} dir */
  const lookup = (dir) => process.env.CLAUDE_CODE_PROJECT_DIR_NAME ?? `plain${dir}`;
  process.env.CLAUDE_CODE_PROJECT_DIR_NAME = "my-name";
  assert.deepEqual(folderNames("-x", lookup), ["my-name", "plain-x"]);
  assert.equal(process.env.CLAUDE_CODE_PROJECT_DIR_NAME, "my-name", "the setting is put back");
});

test("the real SDK with both settings gives both names", () => {
  useConfig();
  process.env.CLAUDE_CODE_PROJECT_DIR_NAME = "my-name";
  assert.deepEqual(folderNames("/no-such-root/a_b"), ["my-name", "-no-such-root-a-b"]);
});

test("no name from the lookup: no folder, and no chat ids", () => {
  useConfig();
  assert.deepEqual(
    chatFolders("/no-such-root/x", () => null),
    [],
  );
  assert.equal(chatIds([]), null);
});

test("chatIds: the chats of both folders; a missing one beside a found one is fine", () => {
  const cfg = useConfig();
  const a = path.join(cfg, "a");
  const b = path.join(cfg, "b");
  mkdirSync(a);
  mkdirSync(b);
  writeFileSync(path.join(a, "one.jsonl"), "");
  writeFileSync(path.join(b, "two.jsonl"), "");
  assert.deepEqual([...(chatIds([a, b, path.join(cfg, "gone")]) ?? [])].sort(), ["one", "two"]);
});

test("chatIds: a folder that is a link to a gone target, beside a readable one: null", () => {
  const cfg = useConfig();
  const open = path.join(cfg, "open");
  mkdirSync(open);
  writeFileSync(path.join(open, "two.jsonl"), "");
  const dangling = path.join(cfg, "dangling");
  symlinkSync(path.join(cfg, "no-such-target"), dangling);
  assert.equal(chatIds([dangling, open]), null);
});

test("chatIds: no folder found, or one unreadable beside a readable one: null", () => {
  const cfg = useConfig();
  assert.equal(chatIds([path.join(cfg, "gone")]), null);
  const shut = path.join(cfg, "shut");
  const open = path.join(cfg, "open");
  mkdirSync(shut);
  mkdirSync(open);
  writeFileSync(path.join(shut, "one.jsonl"), "");
  writeFileSync(path.join(open, "two.jsonl"), "");
  chmodSync(shut, 0o000);
  try {
    assert.equal(chatIds([shut, open]), null);
  } finally {
    chmodSync(shut, 0o755);
  }
});
