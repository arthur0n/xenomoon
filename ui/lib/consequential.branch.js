// Does a `git branch ...` word list create a branch? Read the way git reads it (git 2.51
// `git branch -h`): words left to right, a `--no-` form cancels its flag, a short group is split
// per letter. "If --list is given, or if there are no non-option arguments, existing branches are
// listed" — so a name with no list or other-job flag creates; an unknown `--no-` word asks.

/** Long flags this reader tracks, by the state key they set. */
const LONG = /** @type {Record<string, string>} */ ({
  copy: "copy",
  track: "track",
  list: "list",
  "show-current": "show-current",
  contains: "contains",
  merged: "merged",
  "points-at": "points-at",
  delete: "delete",
  move: "move",
  "set-upstream-to": "set-upstream-to",
  "unset-upstream": "unset-upstream",
  "edit-description": "edit-description",
});

/** Short letters this reader tracks, by the state key they set. */
const SHORT = /** @type {Record<string, string>} */ ({
  c: "copy",
  C: "copy",
  t: "track",
  l: "list",
  d: "delete",
  D: "delete",
  m: "move",
  M: "move",
  u: "set-upstream-to",
});

/** Keys that put git in list mode. `no-contains`/`no-merged` are filters, not cancellations. */
const LIST = [
  "list",
  "show-current",
  "contains",
  "merged",
  "points-at",
  "no-contains",
  "no-merged",
];
/** Keys that give the command another job than creating. */
const OTHER_JOB = ["delete", "move", "set-upstream-to", "unset-upstream", "edit-description"];
/** Every other `--no-` form git branch knows: cancels nothing this reader tracks. */
const KNOWN_NO = [
  "verbose", "quiet", "color", "abbrev", "omit-empty", "create-reflog", "force", "column",
  "sort", "ignore-case", "recurse-submodules", "format",
]; // prettier-ignore
/** Long options whose value is the next word when not attached with `=`. */
const VALUED = ["sort", "format", "set-upstream-to"];

/**
 * Read one `--` word into `on`. @param {string} word @param {Set<string>} on
 * @returns {"value" | "unknown" | ""} "value" when the next word is this option's value
 */
function readLong(word, on) {
  const [name = "", attached] = word.slice(2).split("=", 2);
  if (name === "no-contains" || name === "no-merged") on.add(name);
  else if (name.startsWith("no-")) {
    const base = name.slice(3);
    if (LONG[base]) on.delete(LONG[base]);
    else if (!KNOWN_NO.includes(base)) return "unknown";
  } else if (LONG[name]) on.add(LONG[name]);
  return attached === undefined && VALUED.includes(name) ? "value" : "";
}

/** Read one short group into `on`. @param {string} word @param {Set<string>} on
 * @returns {boolean} true when the next word is `-u`'s value */
function readShort(word, on) {
  for (let i = 1; i < word.length; i++) {
    const key = SHORT[word[i] ?? ""];
    if (key) on.add(key);
    if (word[i] === "t" || word[i] === "u") return word[i] === "u" && i === word.length - 1;
  }
  return false;
}

/** Does `git branch <words>` create a branch? @param {string[]} words the words after `branch` */
export function branchWordsCreate(words) {
  /** @type {Set<string>} */
  const on = new Set();
  let names = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? "";
    if (w === "--") {
      names += words.length - i - 1;
      break;
    }
    if (w.startsWith("--")) {
      const r = readLong(w, on);
      if (r === "unknown") return true;
      if (r === "value") i++;
    } else if (w.startsWith("-") && w.length > 1) {
      if (readShort(w, on)) i++;
    } else names++;
  }
  if (on.has("copy")) return true;
  if (on.has("track") && names > 0) return true;
  return names > 0 && ![...LIST, ...OTHER_JOB].some((k) => on.has(k));
}
