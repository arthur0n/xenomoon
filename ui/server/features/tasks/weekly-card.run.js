// The weekly card's wiring on the project server (#326): POST /api/weekly-card (the hub's hand-over,
// this project only, a card taken once), the project's own private filings file
// (weekly-filings.js) and the real filing: `issuekit new` with the project's GitHub login.
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PROJECT_DIR } from "../../core/config.js";
import { NO_FINDINGS_REPO, cardIdParts, cleanCard } from "../../../lib/weekly-card.js";
import { readGithubSettings } from "../../../lib/project-settings.js";
import { SEVERITIES } from "../../cli/weekly-health.js";
import { privateDir, projectCode, readFilings, writeFilings } from "../../cli/weekly-filings.js"; // prettier-ignore
import { resolveRepo } from "../../cli/issuekit-lib.js";
import { projectPost } from "./pause.js";
import { applyTaskOp, readTasks, writeTasks } from "./tasks-store.js";
import { findOpenFlow, issueKeyOf } from "./flow-task.js";
import { fileCard, resumeInterrupted, takeCard } from "./weekly-card.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {(obj: { type: "tasks", tasks: Task[] }) => void} Broadcast */

const ISSUEKIT = fileURLToPath(new URL("../../cli/issuekit.js", import.meta.url));
const FILE_MS = 2 * 60 * 1000;

/** @typedef {(repo: string) => "public" | "private" | null} Visibility */
/** @typedef {{ findingsRepo: (projectDir: string) => string | null, issuesRepo: (projectDir: string) => string | null, visibility: Visibility }} DestinationDeps */

/** A repo's visibility from GitHub (`gh api repos/R`), or null when it cannot be read (a failed
 * command, any output but true or false). `runGh` replaces the command in tests.
 * @param {string} repo
 * @param {(cmd: string, args: string[], opts: { encoding: "utf8", timeout: number }) => { status: number | null, stdout?: unknown }} [runGh]
 * @returns {"public" | "private" | null} */
export const repoVisibility = (repo, runGh = spawnSync) => {
  const r = runGh("gh", ["api", `repos/${repo}`, "--jq", ".private"], { encoding: "utf8", timeout: 30_000 }); // prettier-ignore
  const out = typeof r.stdout === "string" ? r.stdout.trim() : "";
  if (r.status !== 0 || (out !== "true" && out !== "false")) return null;
  return out === "true" ? "private" : "public";
};

/** The repo `issuekit new` files a project's issues into (its issues repo when it has one, else its
 * code repo): the same resolver issuekit uses. Null when it cannot be told.
 * @param {string} projectDir @returns {string | null} */
export function filingRepo(projectDir) {
  try {
    return resolveRepo({}, projectDir) || null;
  } catch {
    return null;
  }
}

/** The settings' `github.findingsRepo`, or null (none, or settings that cannot be read).
 * @param {string} projectDir @returns {string | null} */
export function findingsSetting(projectDir) {
  try {
    return readGithubSettings(projectDir)?.findingsRepo ?? null;
  } catch {
    return null;
  }
}

/** @type {DestinationDeps} */
const REAL_DESTINATION = { findingsRepo: findingsSetting, issuesRepo: filingRepo, visibility: (repo) => repoVisibility(repo) }; // prettier-ignore

/**
 * Where a weekly finding's issue is filed (#326): the settings' `github.findingsRepo` when set,
 * else the project's issues repo. Only a private repo: its visibility is read first, and a public
 * or unreadable one (or none) gives null, so nothing is filed.
 * @param {string} projectDir @param {Partial<DestinationDeps>} [deps] @returns {string | null} */
export function findingsDestination(projectDir, deps = {}) {
  const d = { ...REAL_DESTINATION, ...deps };
  const repo = d.findingsRepo(projectDir) ?? d.issuesRepo(projectDir);
  return repo && d.visibility(repo) === "private" ? repo : null;
}

/** The filings file's functions for fileCard: a number is saved with the repo it was filed into
 * (`repo`, the one issuekit new was told). A saved number of another repo is not this repo's: it
 * reads as a filing that cannot be used, and the filing stops (fileWeekly checks it first).
 * @param {string} dir @param {string} projectDir @param {string} repo */
export const filingsIn = (dir, projectDir, repo) => ({
  filed: (/** @type {string} */ key) => {
    const got = readFilings(dir, projectDir).filed[key];
    if (got && !sameRepo(got.repo, repo)) throw new Error("filed in another repo");
    return got?.issue;
  },
  saveFiled: (/** @type {string} */ key, /** @type {number} */ issue) => {
    const f = readFilings(dir, projectDir);
    return writeFilings(dir, projectDir, { ...f, filed: { ...f.filed, [key]: { repo, issue } } });
  },
});

/** @param {string} a @param {string} b */
const sameRepo = (a, b) => a.toLowerCase() === b.toLowerCase();

/** The line of a card whose private filings file cannot be read. */
const FILINGS_UNREADABLE_NOTE =
  "Nothing was filed: the private filings file cannot be read. Press the button again.";
/** The line of a card whose issues were filed in another repo than the one set now. */
export const OTHER_REPO_NOTE =
  "Nothing was filed: this card's issues went to another repo than the one set now. Set that repo again, or close the card.";

/** The repos this card's issues were filed in: the card's record and its private filings.
 * @param {Task} card @param {string} dir @param {string} projectDir @returns {string[]} */
function heldRepos(card, dir, projectDir) {
  const own = Object.entries(readFilings(dir, projectDir).filed).filter(([key]) => key.startsWith(`${card.weekly?.id ?? ""}#`)); // prettier-ignore
  return [...(card.weekly?.filedIn ? [card.weekly.filedIn] : []), ...own.map(([, f]) => f.repo)];
}

/** Why card `id` files nothing into `repo`, or "": the repo an issue was filed in decides what
 * happens to it, so a card whose issues went to another repo than the one set now stops (its saved
 * numbers name that repo's issues); a filings file that cannot be read stops too.
 * @param {string} id @param {string} dir @param {string} repo @returns {string} */
function heldStop(id, dir, repo) {
  const card = readTasks().find((t) => t.id === id);
  try {
    const held = card ? heldRepos(card, dir, PROJECT_DIR) : [];
    return held.some((r) => !sameRepo(r, repo)) ? OTHER_REPO_NOTE : "";
  } catch {
    return FILINGS_UNREADABLE_NOTE;
  }
}

/** One issue filed with `issuekit new --repo <repo>` in `cwd` (the project's GitHub login); its
 * number. Throws a fixed error, never the command's output. issuekit takes the login of the
 * project in `cwd` (its github block), so a project's issues go out with its own login only.
 * @param {string} cwd @param {string} repo @param {typeof spawn} [spawnImpl] a fake in tests
 * @returns {(title: string, fields: { whatHappened: string }) => Promise<number>} */
export const issuekitNew =
  (cwd, repo, spawnImpl = spawn) =>
  (title, fields) =>
    new Promise((resolve, reject) => {
      const args = [ISSUEKIT, "new", "--title", title, "--repo", repo, "--from-file", "-", "--force"]; // prettier-ignore
      const child = spawnImpl(process.execPath, args, { cwd, shell: false, timeout: FILE_MS });
      let out = "";
      child.stdout.setEncoding("utf8").on("data", (/** @type {string} */ c) => (out += c));
      child.on("error", () => {
        reject(new Error("issuekit new could not run"));
      });
      child.on("close", (code) => {
        const m = /\/issues\/(\d+)/.exec(out);
        if (code === 0 && m) resolve(Number(m[1]));
        else reject(new Error("issuekit new filed no issue"));
      });
      child.stdin.end(JSON.stringify(fields));
    });

/** The board with weekly card `id` changed by `fn`, written and sent. @param {string} id
 * @param {(t: Task) => Task} fn @param {Broadcast} broadcast */
function updateCard(id, fn, broadcast) {
  const list = readTasks().map((t) => (t.id === id ? fn(t) : t));
  writeTasks(list);
  broadcast({ type: "tasks", tasks: list });
}

/**
 * File the ticked findings of weekly card `id` (fileCard) with the real board, filings file and
 * issuekit. `deps` replaces them in tests.
 * @param {string} id @param {Broadcast} broadcast
 * The destination is read once, before anything is filed (findingsDestination). None (no private
 * repo): nothing is filed, and the card can only be closed. Filed in another repo than the
 * project's issues repo: no flow is started on this board (fileCard `elsewhere`).
 * @param {{ dir?: string, fileIssue?: (title: string, fields: { whatHappened: string }) => Promise<number>, destination?: Partial<DestinationDeps> }} [deps]
 * @returns {Promise<void>} */
export async function fileWeekly(id, broadcast, deps = {}) {
  const { dir = privateDir() } = deps;
  const repo = findingsDestination(PROJECT_DIR, deps.destination);
  /** @param {string} note @param {object} [more] */
  const wait = (note, more = {}) => {
    updateCard(id, (t) => (t.weekly ? { ...t, status: "pending", answer: undefined, note, weekly: { ...t.weekly, ...more } } : t), broadcast); // prettier-ignore
  };
  const stop = repo ? heldStop(id, dir, repo) : NO_FINDINGS_REPO;
  if (stop || !repo) {
    wait(stop, repo ? {} : { noFindingsRepo: true });
    return;
  }
  // A flow on this board names an issue of the project's issues repo: one filed elsewhere gets none.
  const own = { ...REAL_DESTINATION, ...deps.destination }.issuesRepo(PROJECT_DIR);
  const elsewhere = own?.toLowerCase() === repo.toLowerCase() ? {} : { elsewhere: repo };
  await fileCard({
    card: () => readTasks().find((t) => t.id === id),
    update: (fn) => {
      updateCard(id, fn, broadcast);
    },
    ...filingsIn(dir, PROJECT_DIR, repo),
    ...elsewhere,
    repo,
    fileIssue: deps.fileIssue ?? issuekitNew(PROJECT_DIR, repo),
    onBoard: (issue) => !!findOpenFlow(readTasks(), issueKeyOf(issue) ?? String(issue)),
    startFlow: (issue) => {
      const res = applyTaskOp({ op: "flow", issue: String(issue) }, new Date().toISOString());
      broadcast({ type: "tasks", tasks: res.list });
      return res.error;
    },
  });
}

/** The refusal of a card that is not exactly a weekly card (400). */
const NOT_A_CARD = Object.freeze({ ok: false, error: "not a weekly card" });
/** The refusal of another project's card: its id's code is not this project's (409). */
const NOT_MINE = Object.freeze({ ok: false, error: "another project's weekly card" });

/**
 * `POST /api/weekly-card` (#326): the hub's card, body `{ project, card }`; 409 for another
 * project (projectPost). Only a fresh card built from the allowed values is kept (cleanCard), else
 * 400. A card counts as taken when its id is on the board or in the private file. A new card goes
 * on the board first, then its id into the private file: a failed board write answers not ok and
 * keeps no id; a failed private save after it answers ok (the board has the card) and the id is
 * saved at the next hand-over of that card or at the server's start. A new card whose issues would
 * have no private repo (findingsDestination, `destination` fakes it in tests) can only be closed.
 * @param {{ projectDir: string, broadcast: Broadcast, now?: () => string, dir?: string, writeBoard?: (list: Task[]) => void, destination?: Partial<DestinationDeps> }} deps
 * @returns {(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse) => void} */
export const makeWeeklyCardPost = ({
  projectDir,
  broadcast,
  now = () => new Date().toISOString(),
  dir = privateDir(),
  writeBoard = writeTasks,
  destination,
}) =>
  projectPost(
    projectDir,
    (body) => {
      const card = cleanCard(body.card, SEVERITIES);
      if (!card) return NOT_A_CARD;
      if (cardIdParts(card.id)?.code !== projectCode(projectDir)) return NOT_MINE;
      if (readFilings(dir, projectDir).taken.includes(card.id)) return { ok: true, taken: false };
      const board = readTasks();
      const fresh = !board.some((t) => t.weekly?.id === card.id);
      const fileable = !fresh || findingsDestination(projectDir, destination) !== null;
      const { list, taken } = takeCard(board, card, now(), fileable);
      if (taken) {
        try {
          writeBoard(list);
        } catch {
          return { ok: false, error: "the board could not be written" };
        }
        broadcast({ type: "tasks", tasks: list });
      }
      keepTaken(dir, projectDir, [card.id]);
      return { ok: true, taken };
    },
    (value) => (value === NOT_A_CARD ? 400 : value === NOT_MINE ? 409 : 200),
  );

/** Save in the project's private file the card ids not yet there; false when it could not be
 * written. @param {string} dir @param {string} projectDir @param {string[]} ids @returns {boolean} */
function keepTaken(dir, projectDir, ids) {
  const f = readFilings(dir, projectDir);
  const fresh = ids.filter((id) => !f.taken.includes(id));
  return !fresh.length || writeFilings(dir, projectDir, { ...f, taken: [...f.taken, ...fresh] }); // prettier-ignore
}

/** At the server's start (#326): a weekly card left in progress waits again for the button, and
 * the id of each weekly card on the board is saved in the private file when it is not there yet.
 * @param {Broadcast} [broadcast] @param {string} [dir] */
export function resumeWeeklyCards(broadcast = () => {}, dir = privateDir()) {
  const board = readTasks();
  keepTaken(
    dir,
    PROJECT_DIR,
    board.flatMap((t) => (t.weekly ? [t.weekly.id] : [])),
  );
  const list = resumeInterrupted(board);
  if (!list) return;
  writeTasks(list);
  broadcast({ type: "tasks", tasks: list });
}
