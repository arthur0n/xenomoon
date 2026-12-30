// The weekly cards' private filings (#326): one file per project, weekly-filings-<code>.json beside
// the Mac check's files (0600, saveFile). `code` is a fixed-length hex code of the project's folder
// (never its name); it is also the last part of the project's card ids. A file holds each filed
// issue as the repo it was filed in and its number (card#finding → { repo, issue }) and the ids of
// the cards it took.
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { saveFile } from "../features/hub/mac-check.js";

/** One filed issue: the repo it was filed in ("owner/name") and its number.
 * @typedef {{ repo: string, issue: number }} Filing */
/** The private filings of one project: `filed` by "<card id>#<findingId>", `taken` the card ids.
 * @typedef {{ filed: Record<string, Filing>, taken: string[] }} Filings */

/** Where the private files are: the Mac check's folder. A test gets an empty temp path, never the
 * owner's home. */
export const privateDir = () =>
  process.env.NODE_TEST_CONTEXT
    ? path.join(tmpdir(), "xenomoon-test-no-weekly-dir")
    : path.join(homedir(), ".xenomoon", "mac-check");

/** The project's code: 12 hex letters of sha256 of its real folder. @param {string} dir */
export function projectCode(dir) {
  let real = path.resolve(dir);
  try {
    real = realpathSync(real);
  } catch {
    // a folder that is not there: its resolved path
  }
  return createHash("sha256").update(real).digest("hex").slice(0, 12);
}

/** The filings file's name of a project. @param {string} projectDir */
export const filingsFile = (projectDir) => `weekly-filings-${projectCode(projectDir)}.json`;

/** The fixed error of a filings file that is there but cannot be read: what was filed cannot be
 * told, so nothing is written (#326, fail closed). */
export const FILINGS_UNREADABLE = "a weekly filings file cannot be read: nothing was written";

/** @param {unknown} e */
const isMissing = (e) => ["ENOENT", "ENOTDIR"].includes(/** @type {NodeJS.ErrnoException} */ (e)?.code ?? ""); // prettier-ignore

/** A filings file: empty only when it is missing; a read or parse error, or a file of another shape,
 * throws FILINGS_UNREADABLE. @param {string} file @returns {Filings} */
function readFile(file) {
  /** @type {string} */
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    if (isMissing(e)) return { filed: {}, taken: [] };
    throw new Error(FILINGS_UNREADABLE, { cause: e });
  }
  /** @type {unknown} */
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(FILINGS_UNREADABLE, { cause: e });
  }
  if (!isFilings(raw)) throw new Error(FILINGS_UNREADABLE);
  return raw;
}

/** @param {unknown} v */
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

/** Is `x` one filed issue: a repo and a number? @param {unknown} x */
const isFiling = (x) => {
  const f = /** @type {Record<string, unknown>} */ (x);
  return isObject(x) && typeof f.repo === "string" && Number.isSafeInteger(f.issue);
};

/** Has `x` the shape of a filings file? @param {unknown} x @returns {x is Filings} */
function isFilings(x) {
  if (!isObject(x)) return false;
  const f = /** @type {Record<string, unknown>} */ (x);
  if (!isObject(f.filed) || !Object.values(/** @type {object} */ (f.filed)).every(isFiling)) return false; // prettier-ignore
  if (f.taken === undefined) f.taken = [];
  return Array.isArray(f.taken);
}

/** A project's filings; empty when missing; throws FILINGS_UNREADABLE when unreadable.
 * @param {string} dir @param {string} projectDir @returns {Filings} */
export const readFilings = (dir, projectDir) => readFile(path.join(dir, filingsFile(projectDir)));

/** @param {string} dir @param {string} projectDir @param {Filings} f @returns {boolean} */
export const writeFilings = (dir, projectDir, f) =>
  saveFile(dir, filingsFile(projectDir), JSON.stringify(f, null, 2));
