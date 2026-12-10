// The one rule that shortens a path for display: the project folder and the install folder are
// cut out of a text (a path or a whole shell command). Plain data in, plain data out. Shared by
// the pages (through ui/app/src/core/paths.js) and the hub list (hub-rows.js).

/** @typedef {{ project?: string, install?: string }} PathFolders - folders cut from a shown path */

/** A code point that clearly ends a path: whitespace or a shell/punctuation separator. */
const SEPARATOR = /^[\s"'`:;,()|&<>=[\]{}]$/u;

/** Start/end of text (undefined) or a separator; anything else may continue a name.
 * @param {string | undefined} c one whole code point @returns {boolean} */
const isSeparator = (c) => c === undefined || SEPARATOR.test(c);

/** The whole code point ending just before `i` (a surrogate pair is one).
 * @param {string} t @param {number} i @returns {string | undefined} */
function codePointBefore(t, i) {
  if (i === 0) return undefined;
  const low = t.charCodeAt(i - 1);
  const pair = low >= 0xdc00 && low <= 0xdfff && i >= 2 && t.charCodeAt(i - 2) >= 0xd800;
  return pair && t.charCodeAt(i - 2) <= 0xdbff ? t.slice(i - 2, i) : t[i - 1];
}

/** The whole code point starting at `i`. @param {string} t @param {number} i
 * @returns {string | undefined} */
const codePointAt = (t, i) =>
  i < t.length ? String.fromCodePoint(/** @type {number} */ (t.codePointAt(i))) : undefined;

/** The project and install folders cut out of a text, only where a folder is clearly the whole
 * path. Rule: a folder is cut only when the code point before it is start of text, whitespace or a
 * separator, and the one after is end of text, whitespace, a separator (→ ".") or `/` (`<dir>/` →
 * ""). Anything else (letters of any script, digits, marks, emoji, `-_.~+@%\*?$`) keeps the text
 * in full. Where both folders match at one place (one inside the other), the longer one is cut. A
 * trailing `/` on a folder is ignored; the folder `/`, an empty or a missing folder shortens
 * nothing.
 * @param {string | undefined} t @param {PathFolders} [folders] @returns {string} */
export function shortenPath(t, folders = {}) {
  const dirs = [folders.project, folders.install]
    .map((d) => d?.replace(/\/+$/, "") ?? "")
    .filter((d) => d !== "")
    .sort((a, b) => b.length - a.length);
  if (dirs.length === 0 || !t) return t ?? "";
  // Each folder's next occurrence (-1: not searched yet; Infinity: none any more). A folder is
  // searched again only once its position was passed, so the call is linear in the text.
  const pos = dirs.map(() => -1);
  /** The first place at or after `i` where any folder starts (Infinity: none).
   * @param {number} i @returns {number} */
  const nextAt = (i) => {
    let min = Infinity;
    dirs.forEach((d, k) => {
      let p = /** @type {number} */ (pos[k]);
      if (p < i) {
        const n = t.indexOf(d, i);
        p = n === -1 ? Infinity : n;
        pos[k] = p;
      }
      if (p < min) min = p;
    });
    return min;
  };
  let out = "";
  let from = 0;
  for (let at = nextAt(0); at !== Infinity;) {
    if (isSeparator(codePointBefore(t, at))) {
      for (const dir of dirs) {
        if (!t.startsWith(dir, at)) continue;
        const end = at + dir.length;
        const next = codePointAt(t, end);
        if (next === "/") {
          out += t.slice(from, at);
          from = end + 1;
          break;
        }
        if (isSeparator(next)) {
          out += t.slice(from, at) + ".";
          from = end;
          break;
        }
      }
    }
    at = nextAt(Math.max(from, at + 1));
  }
  return out + t.slice(from);
}
