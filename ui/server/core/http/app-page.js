// The React project page (#127) on the project server: /app/ answers the built project.html and
// /app/<path> a file of ui/app/dist/, both through the hub's sender (one set of path rules); /app
// redirects to /app/. Another spelling that the static server would map onto ui/app/ (//app, /./app,
// /APP on a case-blind disk) is a 404, so no source file of ui/app/ is ever served.
import fs from "node:fs";
import path from "node:path";
import { appPaths } from "../app-build.js";
import { BASE_HEADERS, sendPageFile } from "./page-file.js";

/** @typedef {import("node:http").IncomingMessage} Req */
/** @typedef {import("node:http").ServerResponse} Res */

const PREFIX = "/app";
const PAGE = "project.html";
const NOT_BUILT = "the page is not built yet";

/** How a pathname meets the rule: "own" (/app or under /app/), "alias" (another spelling the static
 * server would resolve into ui/app/: extra or dot segments, other letter case) or null (not the rule).
 * @param {string} pathname @returns {"own" | "alias" | null} */
export function appRouteKind(pathname) {
  if (pathname === PREFIX || pathname.startsWith(`${PREFIX}/`)) return "own";
  const norm = path.posix.normalize(`/${pathname.replace(/^\/+/, "")}`).toLowerCase();
  return norm === PREFIX || norm.startsWith(`${PREFIX}/`) ? "alias" : null;
}

/** @param {Res} res @param {number} status @param {string} text @param {Record<string, string>} [extra] */
function sendText(res, status, text, extra = {}) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8", ...BASE_HEADERS, ...extra });
  res.end(text);
}

/** @param {Res} res @param {unknown} err */
function failed(res, err) {
  if (res.headersSent) res.destroy();
  else sendText(res, 500, `page error: ${err instanceof Error ? err.message : String(err)}`);
}

/** @typedef {{ phase?: "building" | "ok" | "failed", text: string, retryAfter?: number }} PageState */

/** @param {Res} res @param {string | PageState | undefined} s */
function sendMissing(res, s) {
  const { text, retryAfter } = typeof s === "object" ? s : { text: s ?? NOT_BUILT };
  sendText(res, 503, text, retryAfter === undefined ? {} : { "retry-after": String(retryAfter) });
}

/** The /app/ rule for the project server's request handler. `state` gives the build state: while
 * its phase is "building" every /app/ GET (the page and its files) is that 503, even with an older
 * page on disk, so a page never meets files of another build; once settled, its text is the reason
 * shown while project.html is missing (without a state: not built yet).
 * @param {{ distDir?: string, state?: () => string | PageState }} [o]
 * @returns {(req: Req, res: Res, pathname: string) => boolean} true when the request was answered */
export function makeAppPage({ distDir = appPaths().distDir, state } = {}) {
  return (req, res, pathname) => {
    const kind = appRouteKind(pathname);
    if (kind === null) return false;
    const url = req.url ?? "";
    const s = state?.();
    if (kind === "alias") sendText(res, 404, "not found");
    else if (req.method !== "GET" && req.method !== "HEAD")
      sendText(res, 405, "method not allowed", { allow: "GET, HEAD" });
    else if (pathname === PREFIX) {
      const q = url.indexOf("?");
      // 302, not 308: a browser keeps a 308 for good, and a localhost port can serve another program later.
      sendText(res, 302, "found", { location: `${PREFIX}/${q === -1 ? "" : url.slice(q)}` });
    } else if (typeof s === "object" && s.phase === "building") sendMissing(res, s);
    else if (pathname === `${PREFIX}/` && !fs.existsSync(path.join(distDir, PAGE)))
      sendMissing(res, s);
    else {
      const rest = pathname.slice(PREFIX.length);
      sendPageFile(res, distDir, rest, { index: PAGE, hidden: ["index.html"] }).catch((err) => {
        failed(res, err);
      });
    }
    return true;
  };
}
