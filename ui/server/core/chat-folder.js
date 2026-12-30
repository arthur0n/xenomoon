// The project's chat folders (#339): where Claude Code saves this project's chats. The folder
// names come from the installed Agent SDK only, never from a copy of its naming rule: the name
// for the project path (any character, a symlink, a long path), and the one under
// CLAUDE_CODE_PROJECT_DIR_NAME. Both sit under CLAUDE_CONFIG_DIR, else ~/.claude. Asked each
// time: one lookup is far under a millisecond.
import { randomUUID } from "node:crypto";
import { lstatSync, readdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { getSessionInfo } from "@anthropic-ai/claude-agent-sdk";
import { PROJECT_DIR } from "./config.js";

/** The setting that gives the chat folder a name of its own. */
const CUSTOM_NAME = "CLAUDE_CODE_PROJECT_DIR_NAME";

/** The folder name for project `dir` under the current settings, or null when none arrived.
 * @typedef {(dir: string) => string | null} NameLookup */

/** The SDK's folder name for `dir`: getSessionInfo with a store that only notes the key it is
 * asked for (sdk.d.ts SessionKey.projectKey). The store's `load` runs before the call returns.
 * A throw, an error or no name (a later SDK that works otherwise): null, so nothing is removed.
 * @type {NameLookup} */
export function sdkFolderName(dir) {
  /** @type {string | null} */
  let name = null;
  /** @type {import("@anthropic-ai/claude-agent-sdk").SessionStore} */
  const store = {
    append: async () => {},
    load: async (key) => {
      if (typeof key?.projectKey === "string" && key.projectKey) name = key.projectKey;
      return null;
    },
  };
  try {
    getSessionInfo(randomUUID(), { dir, sessionStore: store }).catch(() => {});
  } catch {
    return null;
  }
  return name;
}

/** The folder names for `dir`: the one under the current settings first, then the ordinary one
 * (CLAUDE_CODE_PROJECT_DIR_NAME left out for that one lookup), each once.
 * @param {string} dir @param {NameLookup} [lookup] @returns {string[]} */
export function folderNames(dir, lookup = sdkFolderName) {
  const now = lookup(dir);
  const custom = process.env[CUSTOM_NAME];
  /** @type {string | null} */
  let plain = now;
  if (custom !== undefined) {
    delete process.env[CUSTOM_NAME];
    try {
      plain = lookup(dir);
    } finally {
      process.env[CUSTOM_NAME] = custom;
    }
  }
  /** @type {string[]} */
  const names = [];
  for (const n of [now, plain]) if (n && !names.includes(n)) names.push(n);
  return names;
}

/** The folder that holds `projects/`: CLAUDE_CONFIG_DIR (a relative one from the project's real
 * folder), else ~/.claude; NFC, as Claude Code writes it.
 * @param {string} dir @returns {string} */
export function chatBase(dir) {
  const set = process.env.CLAUDE_CONFIG_DIR;
  if (!set) return path.join(homedir(), ".claude").normalize("NFC");
  let real = dir;
  try {
    real = realpathSync(dir);
  } catch {
    // no real path: the path as given
  }
  return path.resolve(real, set).normalize("NFC");
}

/** The chat folders of project `dir`, the custom one first; [] when no name arrived.
 * @param {string} [dir] @param {NameLookup} [lookup] @returns {string[]} */
export function chatFolders(dir = PROJECT_DIR, lookup = sdkFolderName) {
  const base = chatBase(dir);
  return folderNames(dir, lookup).map((n) => path.join(base, "projects", n));
}

/** One folder or a list as a list, each once. @param {string | string[]} dirs @returns {string[]} */
export const folderList = (dirs) => [...new Set(typeof dirs === "string" ? [dirs] : dirs)];

/** Is there an entry at `dir` itself (a link counts, also one whose target is gone)?
 * @param {string} dir */
function hasEntry(dir) {
  try {
    lstatSync(dir);
    return true;
  } catch {
    return false;
  }
}

/** The chat ids in the folders, or null when no folder is there or one cannot be read: then no
 * one may conclude a chat is gone. A missing folder (no entry at all) beside a found one is
 * normal; a link whose target is gone counts as unreadable.
 * @param {string | string[]} [dirs] @returns {Set<string> | null} */
export function chatIds(dirs = chatFolders()) {
  /** @type {Set<string>} */
  const ids = new Set();
  let found = false;
  for (const dir of folderList(dirs)) {
    /** @type {string[]} */
    let files;
    try {
      files = readdirSync(dir);
    } catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code === "ENOENT" && !hasEntry(dir)) continue;
      return null; // unreadable, or a link whose target is gone
    }
    found = true;
    for (const f of files) if (f.endsWith(".jsonl")) ids.add(f.slice(0, -".jsonl".length));
  }
  return found ? ids : null;
}
