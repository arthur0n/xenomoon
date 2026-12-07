// The React project page (#127) on the project server, last in the request handler: / answers the
// built project.html and /assets/<file> a file of ui/app/dist/assets/, both through the hub's sender
// (one set of path rules; the hub page dist/index.html is a 404 under any spelling). /app and /app/
// (the page's old address) redirect to /; every other path is a 404: no file of ui/ is served.
import fs from "node:fs";
import path from "node:path";
import { appPaths } from "../app-build.js";
import { BASE_HEADERS, sendPageFile } from "./page-file.js";

/** @typedef {import("node:http").IncomingMessage} Req */
/** @typedef {import("node:http").ServerResponse} Res */

const PAGE = "project.html";
const ASSETS = "/assets/";
const OLD = ["/app", "/app/"];
const NOT_BUILT = "the page is not built yet";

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

/** The page rule, the request handler's last step. Rule: 503 while building; after a failed build
 * 503 only when no project.html exists, else the last built page is served (200).
 * `state` gives the build state: while its phase
 * is "building" / and /assets/ are that 503, even with an older page on disk, so a page never meets
 * files of another build; once settled, its text is the reason shown while project.html is missing
 * (without a state: not built yet). A method other than GET/HEAD on / , /assets/ or /app is a 405.
 * @param {{ distDir?: string, state?: () => string | PageState }} [o]
 * @returns {(req: Req, res: Res, pathname: string) => boolean} true (every request is answered) */
export function makeAppPage({ distDir = appPaths().distDir, state } = {}) {
  return (req, res, pathname) => {
    const own = pathname === "/" || pathname.startsWith(ASSETS);
    const old = OLD.includes(pathname);
    const url = req.url ?? "";
    const s = state?.();
    if (!own && !old) sendText(res, 404, "not found");
    else if (req.method !== "GET" && req.method !== "HEAD")
      sendText(res, 405, "method not allowed", { allow: "GET, HEAD" });
    else if (old) {
      const q = url.indexOf("?");
      // 302, not 308: a browser keeps a 308 for good, and a localhost port can serve another program later.
      sendText(res, 302, "found", { location: `/${q === -1 ? "" : url.slice(q)}` });
    } else if (typeof s === "object" && s.phase === "building") sendMissing(res, s);
    else if (pathname === "/" && !fs.existsSync(path.join(distDir, PAGE))) sendMissing(res, s);
    else {
      sendPageFile(res, distDir, pathname, { index: PAGE, hidden: ["index.html"] }).catch((err) => {
        failed(res, err);
      });
    }
    return true;
  };
}
