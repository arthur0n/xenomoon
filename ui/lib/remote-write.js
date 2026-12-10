/** Which git and gh calls write to a remote (#140), and the one reading of git's global options:
 * issuekit-remote.js (its runners), the git identity hook and every git-command reader use it.
 * Pure. Verified on git 2.51.2 (`git help git`, OPTIONS) and gh's own `--help`. */

/** git global options whose value is the next word (or attached as `--x=value`): `git help git`
 * OPTIONS on git 2.51.2. `--attr-source <tree-ish>` takes the next word (verified: `git --attr-source
 * HEAD status` runs status). `--super-prefix` is gone (`git --super-prefix x status`: "unknown option"). */
export const GIT_VALUE_OPTS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--attr-source",
]);
/** git global options with no value (`git help git`, git 2.51.2); `--exec-path` and `--list-cmds`
 * take a value only attached (`--exec-path=<path>`, `--list-cmds=<group>`). */
export const GIT_FLAG_OPTS = new Set(["-v", "--version", "-h", "--help", "-p", "--paginate", "-P", "--no-pager", "--bare", "--no-replace-objects", "--no-lazy-fetch", "--no-optional-locks", "--no-advice", "--literal-pathspecs", "--glob-pathspecs", "--noglob-pathspecs", "--icase-pathspecs", "--html-path", "--man-path", "--info-path", "--exec-path"]); // prettier-ignore
const GIT_ATTACHED_ONLY = new Set(["--exec-path", "--list-cmds"]);

/** How a git global option word reads: "value" (the next word is its value), "attached" (its
 * value is in the word), "flag" (no value), or null when git's documented options do not hold it,
 * so the word after it, and so the git command, cannot be read. @param {string} t
 * @returns {"value" | "attached" | "flag" | null} */
export function gitOptionKind(t) {
  if (GIT_VALUE_OPTS.has(t)) return "value";
  const name = t.split("=")[0] ?? "";
  if (
    t.startsWith("--") &&
    t.includes("=") &&
    (GIT_VALUE_OPTS.has(name) || GIT_ATTACHED_ONLY.has(name))
  )
    // prettier-ignore
    return "attached";
  return GIT_FLAG_OPTS.has(t) ? "flag" : null;
}

/** The git verb and the words after it, skipping the global options; `null` when an option before
 * the verb is not known, so the verb cannot be read. @param {string[]} args
 * @returns {{ verb: string, rest: string[] } | null} */
export function gitVerb(args) {
  let i = 0;
  for (; (args[i] ?? "").startsWith("-"); i++) {
    const kind = gitOptionKind(args[i] ?? "");
    if (!kind) return null;
    if (kind === "value") i++;
  }
  return { verb: args[i] ?? "", rest: args.slice(i + 1) };
}

/** The git commands that send commits to a remote: `push`, `send-pack`, and the `push` of the
 * external `git subtree` / `git lfs`. @param {string} verb @param {string[]} rest */
export const isPushVerb = (verb, rest) =>
  verb === "push" ||
  verb === "send-pack" ||
  (["subtree", "lfs"].includes(verb) && rest.includes("push"));

/** Why `git args` counts as a write: "push", "unreadable", or "" for none. @param {string[]} args */
export function gitWrite(args) {
  const v = gitVerb(args);
  if (!v) return "unreadable";
  return isPushVerb(v.verb, v.rest) ? "push" : "";
}

/** `gh <group> <verb>` pairs that write nothing to GitHub: reads, and `auth switch`, which only
 * changes the machine's active stored account (#157). Every other gh call counts as a write (fail-closed).
 * @type {Record<string, string[] | undefined>} */
const GH_READS = {
  issue: ["view", "list", "status"],
  pr: ["view", "list", "checks", "diff", "status"],
  run: ["view", "list"],
  repo: ["view"],
  label: ["list"],
  auth: ["status", "switch"],
};
/** `gh api --help` flags that matter here: the method and the body/field flags (a field makes the
 * default method POST). Short ones: `i` takes no value, the others take the attached rest or the
 * next word; pflag reads a cluster such as `-ifa=b` as `-i -f a=b`. */
const GH_API_LONG = new Set(["--method", "--field", "--raw-field", "--input"]);
const GH_API_SHORT_VALUE = new Set(["f", "F", "X", "H", "q", "p", "t"]);

/** One flag word of `gh api`: the method it sets, whether it is a field, whether it eats `next`.
 * @param {string} a @param {string} next @returns {{ method?: string, field: boolean, usedNext: boolean }} */
function apiFlag(a, next) {
  const long = /^(--[\w-]+)(=([\s\S]*))?$/.exec(a);
  if (long) {
    if (!GH_API_LONG.has(long[1] ?? "")) return { field: false, usedNext: false };
    const value = long[2] ? (long[3] ?? "") : next;
    const method = long[1] === "--method";
    return { method: method ? value : undefined, field: !method, usedNext: !long[2] };
  }
  const cluster = /^-[^-]/.test(a) ? a.slice(1) : "";
  for (let j = 0; j < cluster.length; j++) {
    const c = cluster[j] ?? "";
    if (c === "i") continue;
    if (!GH_API_SHORT_VALUE.has(c)) break; // gh refuses an unknown shorthand: no request
    const rest = cluster.slice(j + 1);
    const value = rest || next;
    return { method: c === "X" ? value : undefined, field: c === "f" || c === "F", usedNext: !rest }; // prettier-ignore
  }
  return { field: false, usedNext: false };
}

/** The HTTP method of a `gh api` call — `-X`/`--method` when given (the last wins), else POST with
 * a field or `--input` (`gh api --help`: "`POST` if any parameters were added"), else GET — and its
 * positional words (the endpoint; a value of a flag this reader does not know counts too).
 * @param {string[]} args the words after `gh` */
function readApi(args) {
  let method = "";
  let fields = false;
  /** @type {string[]} */
  const positionals = [];
  for (let i = 1; i < args.length; i++) {
    const a = args[i] ?? "";
    const s = apiFlag(a, args[i + 1] ?? "");
    if (s.usedNext) i++;
    else if (!a.startsWith("-")) positionals.push(a);
    method = s.method ?? method;
    fields ||= s.field;
  }
  return { method: (method || (fields ? "POST" : "GET")).toUpperCase(), positionals };
}

/** True when `cmd args` would write to a remote: a `git push`/`send-pack`/`subtree push`/`lfs push`
 * (or a git call whose verb cannot be read), or any `gh` call that is not a known read (a `gh api`
 * read is GET or HEAD). Pure. @param {string} cmd @param {string[]} args @returns {boolean} */
export function isRemoteWrite(cmd, args) {
  if (cmd === "git") return gitWrite(args) !== "";
  if (cmd !== "gh") return false;
  const [group = "", verb = ""] = args;
  if (group === "api") return !["GET", "HEAD"].includes(readApi(args).method);
  return !(GH_READS[group] ?? []).includes(verb);
}

/** The gh writes `github.noAgentPush` does NOT cover (the setting means: no agent push and no
 * pull-request or ref write; issue comments and labels stay the agent's). Every other gh write is
 * covered (fail-closed): `gh pr` writes, `gh repo sync`, `gh release create`, `gh workflow run`,
 * `gh api graphql`, and any `gh api` write with a path that is not an issue or label path. */
export const AGENT_GH_WRITES = {
  groups: ["issue", "label"],
  apiPath: /^\/?repos\/[^/\s]+\/[^/\s]+\/(issues|labels)(\/[^\s?]*)?(\?\S*)?$/,
};

/** True when the gh call `args` (the words after `gh`) is a write `noAgentPush` keeps for the owner.
 * A `gh api` write is the agent's only when it has a path and every positional word is an issue or
 * label path. @param {string[]} args */
export function isOwnerOnlyGhWrite(args) {
  if (!isRemoteWrite("gh", args)) return false;
  const group = args[0] ?? "";
  if (group !== "api") return !AGENT_GH_WRITES.groups.includes(group);
  const { positionals } = readApi(args);
  return !positionals.length || !positionals.every((p) => AGENT_GH_WRITES.apiPath.test(p));
}
