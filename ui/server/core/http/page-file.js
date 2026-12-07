// The built pages (#94, #127): GET answers a file from the dist/ folder, for the hub (at /) and the
// project server (at /). "/" is the index page; every other path is looked up inside dist/ only. A dot segment
// (".", "..", the build record, any dot-file), NUL, a bad escape, a directory, a missing or hidden file
// or a symlink out of dist/ is a 404; no index fallback. Every .html answer is no-cache.
import fs from "node:fs/promises";
import path from "node:path";

/** @type {Record<string, string>} */
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".png": "image/png",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

/** Every page-route answer refuses to be shown inside a frame (the old header and the CSP one). */
export const BASE_HEADERS = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
};

/** The path segments under dist/ for a request pathname, or null when it may not be served.
 * @param {string} pathname @param {string} [index] the file "/" stands for @returns {string[] | null} */
export function pageSegments(pathname, index = "index.html") {
  /** @type {string} */
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return null;
  const segments = decoded.split("/").filter((s) => s !== "");
  if (segments.length === 0) return [index];
  return segments.some((s) => s.startsWith(".")) ? null : segments;
}

/** Whether two stats name the same file on disk (device + inode). */
const sameFile = (
  /** @type {import("node:fs").Stats} */ a,
  /** @type {import("node:fs").Stats} */ b,
) => a.dev === b.dev && a.ino === b.ino;

/** Whether `st` is one of the hidden files, compared by file identity (device + inode), not by the
 * request's spelling: on a case-blind disk /INDEX.html and a symlink to index.html are the same file.
 * @param {string} realDist @param {string[]} hidden @param {import("node:fs").Stats} st */
async function isHidden(realDist, hidden, st) {
  for (const rel of hidden) {
    const h = await fs.stat(path.join(realDist, rel)).catch(() => null);
    if (h && sameFile(h, st)) return true;
  }
  return false;
}

/** The real path of the file to send, or null when it is missing, not a file, outside dist/ or a
 * hidden file under any spelling.
 * @param {string} distDir @param {string[]} segments @param {string[]} hidden @returns {Promise<string | null>} */
async function resolveInside(distDir, segments, hidden) {
  try {
    const realDist = await fs.realpath(distDir);
    const real = await fs.realpath(path.join(realDist, ...segments));
    if (!real.startsWith(realDist + path.sep)) return null;
    const st = await fs.stat(real);
    return st.isFile() && !(await isHidden(realDist, hidden, st)) ? real : null;
  } catch {
    return null;
  }
}

/** @param {import("node:http").ServerResponse} res */
function notFound(res) {
  res.writeHead(404, { "content-type": "text/plain", ...BASE_HEADERS });
  res.end("not found");
}

/** Answer one GET from `distDir`; the caller has already run the Host/Origin guard. `index` is the
 * file "/" answers; a `hidden` file (relative to dist/) is a 404 whatever path reaches it.
 * @param {import("node:http").ServerResponse} res @param {string} distDir @param {string} pathname
 * @param {{ index?: string, hidden?: string[] }} [o] @returns {Promise<void>} */
export async function sendPageFile(res, distDir, pathname, { index, hidden = [] } = {}) {
  const segments = pageSegments(pathname, index);
  const file = segments ? await resolveInside(distDir, segments, hidden) : null;
  if (!file) {
    notFound(res);
    return;
  }
  const body = await fs.readFile(file);
  /** @type {Record<string, string>} */
  const headers = {
    "content-type": TYPES[path.extname(file)] ?? "application/octet-stream",
    ...BASE_HEADERS,
  };
  if (path.extname(file) === ".html") headers["cache-control"] = "no-cache";
  res.writeHead(200, headers);
  res.end(body);
}
