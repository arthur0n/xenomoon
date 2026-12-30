// The repo's own folder (#334): which files an agent may change there with no issue, what is open
// now, and the list of those changes. The owner's order in the chat opens the files it names until
// the turn ends (slice 1); the setup chat may change them after the owner's yes on each card (slice
// 2); the next real issue takes the listed changes along (slice 3, issuekit worktree), and after it
// lands the folder moves up to origin (slice 4, issuekit cleanup).
// The state is <project>/.xenomoon/own-folder-changes.json, a protected state file
// (project-paths.js STATE_NAMES): only this module writes it. Node builtins + ui/lib only: the
// PreToolUse hooks import it. Stated limit: a shell command that writes a file is not seen.
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { withFileLock } from "./file-lock.js";
import { writeAtomic } from "./install-config.js";
import { sameIssue } from "./issue-ref.js";
import { CLIENT_LIBRARY_DIR } from "./library-paths.js";
import { linkedWorktreeRoots, within } from "./linked-worktrees.js";
import { projectOwnFolderChangesFile, realAsFarAsExists } from "./project-paths.js";
import { loadWorkspace } from "./workspace.js";

/** Why a file of the own folder changed: the install, the setup chat, the owner's order.
 * @typedef {"install" | "setup" | "order"} ChangeWhy */
/** One listed change: the file (relative to its repo, `/`-separated), its repo (a workspace child's
 * name; none for a one-repo project), why, when; the issue that took it and the copy it took (a
 * commit kept in the repo's git, never pushed) and when it took it; landed once that issue landed
 * with it.
 * @typedef {{ file: string, repo?: string, why: ChangeWhy, at: string, issue?: string, copy?: string, takenAt?: string, landed?: boolean }} OwnChange */
/** Files the owner's order opened for one chat until its turn ends: real absolute paths, and the
 * typed message (its time) that opened them. @typedef {{ session: string, files: string[], message: string, at: string }} OpenGrant */
/** The setup chat: its SDK session id (null until the SDK names it). @typedef {{ session: string | null, at: string }} SetupChat */
/** @typedef {{ changes: OwnChange[], open: OpenGrant[], spent: Record<string, string[]>, setup: SetupChat | null }} OwnState */

/** Text files of docs/ (library entries included) and design/ an agent may change: every other
 * extension is code. */
export const TEXT_EXTENSIONS = ["md", "mdx", "markdown", "txt"];
const TEXT_FILE = new RegExp(`\\.(${TEXT_EXTENSIONS.join("|")})$`);

/** The README names an agent may change. */
const READMES = ["readme", "readme.md", "readme.txt", "readme.rst"];

/** Whether `rel` (relative to a repo's own folder) is a file an agent may change there with no
 * issue: CLAUDE.md or .claude/CLAUDE.md (the rest of .claude/ stays closed), .gitignore, a README,
 * the library folder (docs/library, as one change) and its text entries, a text file in docs/ or
 * design/. Code never is. @param {string} rel @returns {boolean} */
export function ownFolderRel(rel) {
  const low = rel.split(path.sep).join("/").replace(/\/+$/, "").toLowerCase();
  if (!low || low.split("/").includes("..")) return false;
  if (["claude.md", ".claude/claude.md", ".gitignore", ...READMES].includes(low)) return true;
  if (low === CLIENT_LIBRARY_DIR) return true;
  return /^(docs|design)\//.test(low) && TEXT_FILE.test(low);
}

/** The project's own folders: each repo of a workspace (with its name), then the project folder
 * itself (the folder above several repos: changed at once, no issue takes it). A manifest that
 * cannot be read keeps the project folder alone. @param {string} projectDir
 * @returns {{ root: string, repo?: string, parent?: true }[]} */
export function ownFolders(projectDir) {
  /** @type {{ root: string, repo?: string, parent?: true }[]} */ let repos = [];
  try {
    repos = (loadWorkspace(projectDir)?.repos ?? []).map((r) => ({ root: realAsFarAsExists(path.resolve(r.dir)), repo: r.name })); // prettier-ignore
  } catch {
    /* broken manifest: the project folder alone */
  }
  const own = realAsFarAsExists(path.resolve(projectDir));
  return repos.length ? [...repos, { root: own, parent: true }] : [{ root: own }];
}

/** Where `filePath` sits in the project's own folders: the folder, its repo and the path relative
 * to it; null outside them or inside a linked worktree (an issue's folder). Relative paths resolve
 * against `base` (default: projectDir); symlinks are resolved.
 * @param {string} projectDir @param {unknown} filePath @param {string} [base]
 * @returns {{ root: string, repo?: string, parent?: true, rel: string, real: string } | null} */
export function placeInOwnFolder(projectDir, filePath, base = projectDir) {
  if (typeof filePath !== "string" || !filePath || filePath.includes("\0")) return null;
  if (typeof projectDir !== "string" || !path.isAbsolute(projectDir)) return null;
  const real = realAsFarAsExists(path.resolve(base, filePath));
  for (const f of ownFolders(projectDir)) {
    if (!within(real, f.root)) continue;
    if (linkedWorktreeRoots(f.root).some((w) => w !== f.root && within(real, w))) return null;
    return { ...f, rel: path.relative(f.root, real).split(path.sep).join("/"), real };
  }
  return null;
}

/** Whether `filePath` is a file of the own folder an agent may change with no issue.
 * @param {string} projectDir @param {unknown} filePath @param {string} [base] */
export function isOwnFolderFile(projectDir, filePath, base = projectDir) {
  const at = placeInOwnFolder(projectDir, filePath, base);
  return !!at && ownFolderRel(at.rel);
}

/** An empty state. @returns {OwnState} */
const empty = () => ({ changes: [], open: [], spent: {}, setup: null });

/** The state, empty when the file is missing or bad. @param {string} projectDir @returns {OwnState} */
export function readOwnState(projectDir) {
  try {
    /** @type {unknown} */
    const parsed = JSON.parse(readFileSync(projectOwnFolderChangesFile(projectDir), "utf8"));
    const raw = /** @type {Partial<OwnState>} */ (parsed);
    return {
      changes: Array.isArray(raw.changes) ? raw.changes.filter((c) => typeof c?.file === "string") : [], // prettier-ignore
      open: Array.isArray(raw.open) ? raw.open.filter((g) => typeof g?.session === "string" && Array.isArray(g.files)) : [], // prettier-ignore
      spent: raw.spent && typeof raw.spent === "object" ? raw.spent : {},
      setup: raw.setup && typeof raw.setup === "object" ? raw.setup : null,
    };
  } catch {
    return empty();
  }
}

/** A lock older than this is taken over: its holder died. */
const STALE_LOCK_MS = 30_000;
/** How long a change waits for the lock. */
let lockWaitMs = 2_000;
/** Tests: a shorter wait for the lock. @param {number} ms */
export const setOwnLockWait = (ms) => {
  lockWaitMs = ms;
};

/** Change the state with `fn` and save it, the read, the change and the write under one lock (the
 * hub and the issuekit CLI both change the file); false when the lock or the write failed. Every
 * change of the file goes through here.
 * @param {string} projectDir @param {(s: OwnState) => void} fn @param {number} [waitMs] how long
 *   to wait for the lock @returns {boolean} */
export function updateOwnState(projectDir, fn, waitMs = lockWaitMs) {
  const file = projectOwnFolderChangesFile(projectDir);
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    return withFileLock(
      file,
      () => {
        const s = readOwnState(projectDir);
        fn(s);
        return "ok" in writeAtomic(file, JSON.stringify(s, null, 2) + "\n");
      },
      { waitMs, staleMs: STALE_LOCK_MS },
    );
  } catch {
    return false;
  }
}

/** Add a change to the list: a change of the same file and repo that no issue took yet is kept as
 * it is; one an issue already took gets a new entry, for the next issue.
 * @param {OwnState} s @param {Omit<OwnChange, "at"> & { at?: string }} c */
export function listChange(s, c) {
  const same = (/** @type {OwnChange} */ x) => x.file === c.file && (x.repo ?? "") === (c.repo ?? "") && !x.issue; // prettier-ignore
  if (s.changes.some(same)) return;
  s.changes.push({ ...c, at: c.at ?? new Date().toISOString() });
}

/** Fail closed (#334): the time a close or an end of setup was decided in this process but could
 * not be saved, per chat (setup: SETUP_KEY). An opening from before it is not honoured here. */
/** @type {Map<string, string>} */
const unsavedClose = new Map();
const SETUP_KEY = "\0setup";

/** Whether chat `session` may edit `filePath` now because the owner's order opened it (the file, or
 * a folder above it; the file itself must still be one ownFolderRel allows, never code below an
 * opened folder). @param {{ projectDir: string, session: unknown, filePath: unknown, base?: string }} a */
export function openByOrder({ projectDir, session, filePath, base }) {
  if (typeof session !== "string" || !session) return false;
  if (typeof filePath !== "string" || !filePath || filePath.includes("\0")) return false;
  if (typeof projectDir !== "string" || !path.isAbsolute(projectDir)) return false;
  const real = realAsFarAsExists(path.resolve(base ?? projectDir, filePath));
  if (!isOwnFolderFile(projectDir, real)) return false;
  const closed = unsavedClose.get(session) ?? "";
  return readOwnState(projectDir).open.some(
    (g) => g.session === session && g.at > closed && g.files.some((f) => within(real, f)),
  );
}

/** Whether the typed message at `message` of chat `session` already opened files. @param {OwnState} s
 * @param {string} session @param {string} message */
export const messageSpent = (s, session, message) => (s.spent[session] ?? []).includes(message);

/** The most spent messages kept per chat. */
const KEEP_SPENT = 50;

/** Open `files` for chat `session` until its turn ends, by the typed message at `message`, and list
 * each as a change by order. False when the message already opened files or the write failed.
 * @param {string} projectDir @param {{ session: string, message: string, files: { real: string, rel: string, repo?: string, parent?: true }[] }} a
 * @returns {boolean} */
export function openForOrder(projectDir, { session, message, files }) {
  let ok = true;
  const wrote = updateOwnState(projectDir, (s) => {
    if (messageSpent(s, session, message)) {
      ok = false;
      return;
    }
    const at = new Date().toISOString();
    s.open.push({ session, files: files.map((f) => f.real), message, at });
    s.spent[session] = [...(s.spent[session] ?? []), message].slice(-KEEP_SPENT);
    // A file of the folder above several repos is changed at once and stays there: not listed.
    for (const f of files.filter((x) => !x.parent))
      listChange(s, { file: f.rel, ...(f.repo ? { repo: f.repo } : {}), why: "order", at });
  });
  return ok && wrote;
}

/** Close what the owner's order opened for chat `session`: its turn ended. False when the close
 * could not be saved: this process then honours none of the chat's openings made before now.
 * @param {string} projectDir @param {string | null | undefined} session @returns {boolean} */
export function closeTurn(projectDir, session) {
  if (!session || !readOwnState(projectDir).open.some((g) => g.session === session)) return true;
  const now = new Date().toISOString();
  const saved = updateOwnState(projectDir, (s) => {
    s.open = s.open.filter((g) => g.session !== session);
  });
  if (!saved) unsavedClose.set(session, now);
  return saved;
}

/** The refusal of a resumed run whose old openings could not be closed: the hooks read the file. */
export const RESUME_REFUSED =
  "The files the owner's order opened for this chat could not be closed (another process holds the list of the repo's own folder changes), so this session does not start. Try again in a moment.";

/** Run a chat's whole session: what the owner's order opened for a resumed chat `resumeId` closes
 * before anything runs (the run is refused when that cannot be saved), and what is open for the
 * chat (`idNow`, its id at the end) closes when the session ends, also by an error.
 * @template T @param {string} projectDir
 * @param {string | null} resumeId @param {() => string | null | undefined} idNow
 * @param {() => Promise<T>} run @returns {Promise<T>} */
export async function closingChat(projectDir, resumeId, idNow, run) {
  if (!closeTurn(projectDir, resumeId)) throw new Error(RESUME_REFUSED);
  try {
    return await run();
  } finally {
    closeTurn(projectDir, idNow());
  }
}

/** A chat's whole session on one error path: closingChat around `body`; any error, a refused
 * resume (RESUME_REFUSED) included, goes to `onError`, and `onEnd` (the teardown) runs on every
 * exit. Never rejects, so nothing is left unhandled. @param {string} projectDir
 * @param {string | null} resumeId @param {() => string | null | undefined} idNow
 * @param {{ body: () => Promise<void>, onError: (err: unknown) => void, onEnd: () => void }} h
 * @returns {Promise<void>} */
export async function guardedChat(projectDir, resumeId, idNow, { body, onError, onEnd }) {
  try {
    await closingChat(projectDir, resumeId, idNow, body);
  } catch (err) {
    onError(err);
  } finally {
    onEnd();
  }
}

/** Mark the setup started; `session` is the setup chat's SDK id, or null until the SDK names it.
 * @param {string} projectDir @param {string | null} session */
export function startSetupChat(projectDir, session) {
  updateOwnState(projectDir, (s) => {
    s.setup = { session, at: new Date().toISOString() };
  });
}

/** The SDK named chat `session`: the setup chat's id when `isSetup` and none is known yet; any other
 * chat ends the setup. @param {string} projectDir @param {string} session @param {boolean} isSetup */
export function chatNamed(projectDir, session, isSetup) {
  const setup = readOwnState(projectDir).setup;
  if (!setup || setup.session === session) return;
  if (isSetup && setup.session === null) {
    updateOwnState(projectDir, (s) => {
      if (s.setup) s.setup.session = session;
    });
    return;
  }
  endSetup(projectDir);
}

/** End the setup: another chat started, or an issue passed Screening. When that cannot be saved,
 * this process treats the setup as ended all the same. @param {string} projectDir */
export function endSetup(projectDir) {
  if (!readOwnState(projectDir).setup) return;
  const now = new Date().toISOString();
  const saved = updateOwnState(projectDir, (s) => {
    s.setup = null;
  });
  if (!saved) unsavedClose.set(SETUP_KEY, now);
}

/** Whether an edit of `filePath` by chat `session` is open in the repo's own folder: the owner's
 * order opened it, or the setup chat changes it (its card asks the owner's yes).
 * @param {{ projectDir: string, session: unknown, filePath: unknown, base?: string }} a */
export const ownFolderEditOpen = (a) => openByOrder(a) || setupEditAsks(a);

/** Whether chat `session` is the setup chat, still on. @param {string} projectDir @param {unknown} session */
export function inSetup(projectDir, session) {
  const setup = readOwnState(projectDir).setup;
  if (!setup || setup.at <= (unsavedClose.get(SETUP_KEY) ?? "")) return false;
  return typeof session === "string" && !!session && setup.session === session;
}

/** Whether an edit of `filePath` by chat `session` asks the owner's yes on a card: the setup chat,
 * a file of the own folder an agent may change. @param {{ projectDir: string, session: unknown, filePath: unknown, base?: string }} a */
export function setupEditAsks({ projectDir, session, filePath, base }) {
  return inSetup(projectDir, session) && isOwnFolderFile(projectDir, filePath, base);
}

/** List a change the setup chat makes after the owner's yes; false when the list could not be
 * saved (the change is then not made). @param {string} projectDir @param {unknown} filePath
 * @returns {boolean} */
export function listSetupChange(projectDir, filePath) {
  const at = placeInOwnFolder(projectDir, filePath);
  if (!at || at.parent || !ownFolderRel(at.rel)) return true;
  return updateOwnState(projectDir, (s) => {
    listChange(s, { file: at.rel, ...(at.repo ? { repo: at.repo } : {}), why: "setup" });
  });
}

/** Where the library tool writes a client record with no issue (#334): null when this chat is not
 * the setup chat and the owner's order opened no library here; a refusal when the project has
 * several repos and `repo` names none of them; else the repo's own folder and the call that lists
 * the change; `setup`: the setup chat writes it, so the owner's yes is asked first.
 * (false when the list could not be saved).
 * @typedef {null | { refused: string } | { dir: string, list: () => boolean, setup: boolean }} OwnFolderLibrary */

/** @param {string} projectDir @param {string | null | undefined} session @param {string | undefined} repo
 * @returns {OwnFolderLibrary} */
export function ownFolderLibrary(projectDir, session, repo) {
  const setup = inSetup(projectDir, session);
  const repos = ownFolders(projectDir).filter((f) => !f.parent);
  const f = repo || repos.length > 1 ? repos.find((x) => x.repo === repo) : repos[0];
  const lib = (/** @type {string} */ d) => path.join(d, CLIENT_LIBRARY_DIR, "entry.md");
  const order = repos.some((x) => openByOrder({ projectDir, session, filePath: lib(x.root) }));
  if (!setup && !order) return null;
  if (!f)
    return { refused: repo ? `the project has no repo ${repo}` : "this project has several repos: give `repo`, the repo the entry belongs to" }; // prettier-ignore
  if (!setup && !openByOrder({ projectDir, session, filePath: lib(f.root) })) return null;
  const why = setup ? "setup" : "order";
  return {
    dir: f.root,
    setup,
    list: () =>
      updateOwnState(projectDir, (s) => {
        listChange(s, { file: CLIENT_LIBRARY_DIR, ...(f.repo ? { repo: f.repo } : {}), why });
      }),
  };
}

/** List the files the install wrote in the project folder (relative paths); false when the list
 * could not be saved. The folder above several repos is no repo: its files stay there and no issue
 * takes them, so nothing is listed. @param {string} projectDir @param {string[]} files
 * @returns {boolean} */
export function listInstallFiles(projectDir, files) {
  if (!files.length || ownFolders(projectDir).some((f) => f.parent)) return true;
  return updateOwnState(projectDir, (s) => {
    for (const file of files) listChange(s, { file, why: "install" });
  });
}

/** The changes of `repo` no issue took yet. @param {OwnState} s @param {string | undefined} repo */
export const untaken = (s, repo) =>
  s.changes.filter((c) => !c.issue && (c.repo ?? "") === (repo ?? ""));

/** Mark the changes `issue` took in `repo` landed: its merge into the main branch is confirmed
 * (Publish's cleanup). The issue is matched as the board matches keys (sameIssue): two different
 * repo keys never match. False when that could not be saved. @param {string} projectDir
 * @param {string | undefined} repo @param {string} issue @returns {boolean} */
export function markLanded(projectDir, repo, issue) {
  const mine = (/** @type {OwnChange} */ c) =>
    !!c.issue && !c.landed && (c.repo ?? "") === (repo ?? "") && sameIssue(c.issue, issue);
  if (!readOwnState(projectDir).changes.some(mine)) return true;
  return updateOwnState(projectDir, (s) => {
    for (const c of s.changes.filter(mine)) c.landed = true;
  });
}

/** Give the changes an issue took back to the list: it ended without landing.
 * False when that could not be saved. @param {string} projectDir @param {string} issue
 * @returns {boolean} */
export function giveBack(projectDir, issue) {
  if (!readOwnState(projectDir).changes.some((c) => c.issue === issue && !c.landed)) return true;
  return updateOwnState(projectDir, (s) => {
    s.changes = s.changes.map((c) => {
      if (c.issue !== issue || c.landed) return c;
      const { issue: _i, copy: _c, takenAt: _t, ...rest } = c;
      return rest;
    });
  });
}
