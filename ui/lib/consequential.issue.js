/** Raw issue writes (#114) — moved out of consequential.js (line cap) and re-exported by it, so
 * both layers still import ONE definition from consequential.js. Its ONLY import is its sibling
 * shell-read.js (the tokenizer), which imports nothing: the PreToolUse hook loads this
 * file ON ITS OWN, apart from the other matchers, so a failure of those does not lose it. */
import { baseName, stripRunWords } from "./shell-read.js";

/** @typedef {import("./shell-read.js").Seg} Seg */

// ── raw issue writes ─────────────────────────────────────────────────────────
/* Every agent writes on an issue through issuekit, which builds the text from fields with limits.
 * A raw `gh issue` write, or a `gh api` call that writes an issue, is refused for every agent, by
 * both layers, with the issuekit command to use named.
 *
 * LIMIT, accepted (#114): the matcher reads the command TEXT. It does NOT see a write hidden in a
 * variable (`$GH issue close 3`, `gh $VERB 3`), an alias or a shell function, a script file
 * (`./post.sh`), `eval`, `xargs`, `sh -c '…'`/`bash -c '…'`, a command substitution INSIDE double
 * quotes (`"$(gh issue close 3)"`) or in a heredoc body that is data, a GraphQL query read from a file (`-F query=@q.graphql`), a body
 * that names the endpoint indirectly, and REST issue paths outside the list below (reactions,
 * timeline, sub-issues). Mentions inside quotes and heredoc bodies that are data are deliberately
 * NOT matched; a heredoc fed to `bash`/`sh`/`zsh` on stdin is read as commands. */

/** `gh issue` verbs that write. `new` is gh's own alias for `create`. */
const ISSUE_WRITE_VERBS = new Set(
  "create new edit comment close reopen delete lock unlock pin unpin transfer develop".split(" "),
);
/** REST paths that write an issue or its comments (owner/repo may be gh's `{owner}`/`{repo}`). */
const ISSUE_PATH_RE =
  /(?:^|\/)repos\/[^/\s]+\/[^/\s]+\/issues(?:\/comments\/\d+|\/\d+(?:\/(?:comments|assignees|lock|labels(?:\/[^/?\s]+)?))?)?\/?(?:\?.*)?$/;
/** GraphQL mutation fields that write an issue or its comments. */
const ISSUE_MUTATIONS = new Set(
  (
    "createIssue updateIssue closeIssue reopenIssue deleteIssue addComment updateIssueComment " +
    "deleteIssueComment addLabelsToLabelable removeLabelsFromLabelable lockLockable unlockLockable " +
    "transferIssue pinIssue unpinIssue"
  ).split(" "),
);
const WRITE_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
/** gh global flags that take a value before the subcommand / verb. */
const GH_VALUE_FLAGS = new Set(["-R", "--repo", "--hostname"]);

/** What a `gh api` option that takes a value does with it (`gh api --help`, FLAGS): `method` sets
 * the method, `raw`/`typed` add a body field (`-f`/`-F`), `input` reads a body, `other` only
 * consumes its value. Options not here take no value (`-i`, `--paginate`, `--silent`, …).
 * @typedef {"method" | "raw" | "typed" | "input" | "other"} ApiKind */
/** @type {ReadonlyMap<string, ApiKind>} */
const API_SHORT = new Map([
  ["X", "method"],
  ["f", "raw"],
  ["F", "typed"],
  ["H", "other"],
  ["q", "other"],
  ["t", "other"],
  ["p", "other"],
]);
/** @type {ReadonlyMap<string, ApiKind>} */
const API_LONG = new Map([
  ["method", "method"],
  ["raw-field", "raw"],
  ["field", "typed"],
  ["input", "input"],
  ["header", "other"],
  ["jq", "other"],
  ["template", "other"],
  ["hostname", "other"],
  ["cache", "other"],
  ["preview", "other"],
]);

/** A `gh api` call read ONCE, left to right, the way gh's flag parser reads it.
 * @typedef {{ endpoint: string | null, methods: string[], fields: { typed: boolean, value: string }[], body: boolean, help: boolean }} ApiCall */

/** Record one option's value. @param {ApiCall} p @param {ApiKind} kind @param {string} value */
function applyApi(p, kind, value) {
  if (kind === "method") p.methods.push(value.toUpperCase());
  else if (kind === "raw" || kind === "typed") p.fields.push({ typed: kind === "typed", value });
  if (kind === "raw" || kind === "typed" || kind === "input") p.body = true;
}

/** A long option at `args[i]`; returns how many words it used. @param {ApiCall} p
 * @param {string[]} args @param {number} i */
function readApiLong(p, args, i) {
  const w = args[i] ?? "";
  const eq = w.indexOf("=");
  const name = eq < 0 ? w.slice(2) : w.slice(2, eq);
  // Only the BARE `--help` asks for help; `--help=<anything>` exempts nothing (fail closed).
  if (w === "--help") p.help = true;
  const kind = API_LONG.get(name);
  if (!kind) return 1;
  applyApi(p, kind, eq < 0 ? (args[i + 1] ?? "") : w.slice(eq + 1));
  return eq < 0 ? 2 : 1;
}

/** A cluster of short options at `args[i]` (`-iXPOST`, `-fk=v`, `-X POST`); returns how many
 * words it used. `-h` is not a help request of `gh api` (its help documents only `--help`; `-H` is
 * the header option), so no short option exempts the call. @param {ApiCall} p
 * @param {string[]} args @param {number} i */
function readApiShort(p, args, i) {
  const w = args[i] ?? "";
  for (let k = 1; k < w.length; k++) {
    const c = w[k] ?? "";
    const kind = API_SHORT.get(c);
    if (!kind) continue;
    const rest = w.slice(k + 1).replace(/^=/, "");
    applyApi(p, kind, rest !== "" ? rest : (args[i + 1] ?? ""));
    return rest !== "" ? 1 : 2;
  }
  return 1;
}

/** @param {string[]} args the words after `api` @returns {ApiCall} */
function parseApi(args) {
  /** @type {ApiCall} */
  const p = { endpoint: null, methods: [], fields: [], body: false, help: false };
  let i = 0;
  while (i < args.length) {
    const w = args[i] ?? "";
    if (w === "--") {
      p.endpoint ??= args[i + 1] ?? null;
      break;
    }
    if (w.startsWith("--")) i += readApiLong(p, args, i);
    else if (w.startsWith("-") && w.length > 1) i += readApiShort(p, args, i);
    else {
      p.endpoint ??= w;
      i += 1;
    }
  }
  return p;
}

/** GraphQL names and punctuators; strings, comments and numbers are matched so they are skipped.
 * Lexical rules (GraphQL spec, Lexical Tokens): a comment ends at ANY line terminator (`\n`, `\r`);
 * a block string `"""…"""` spans line terminators and `\"""` inside it does NOT close it; commas,
 * white space and the BOM are ignored tokens (left unmatched here, so skipped). */
const GQL_TOKEN_RE =
  /"""(?:\\"""|[\s\S])*?"""|"(?:\\.|[^"\\])*"|#[^\r\n]*|\d[\w.]*|[_A-Za-z]\w*|[{}():]/g;

/** The listed mutation FIELD a GraphQL document runs, or null. An operation's type is the word at
 * operation position (start of the document, or after its closing brace); an anonymous `{ … }` is
 * a query. A field counts only inside a `mutation` operation (or a fragment, when the document has
 * one), never as an alias (`addComment: viewer`), an argument or a string.
 * @param {string} doc @returns {string | null} */
function graphqlIssueMutation(doc) {
  const t = (doc.match(GQL_TOKEN_RE) ?? []).filter((x) => !/^["#\d]/.test(x));
  /** @type {Gql} */
  const g = {
    depth: 0,
    parens: 0,
    op: null,
    mutationHit: null,
    fragmentHit: null,
    hasMutation: false,
  };
  for (const [i, tok] of t.entries()) {
    gqlStep(g, tok, t[i + 1] ?? "");
    if (g.mutationHit) return g.mutationHit;
  }
  return g.hasMutation ? g.fragmentHit : null;
}

/** @typedef {{ depth: number, parens: number, op: string | null, mutationHit: string | null, fragmentHit: string | null, hasMutation: boolean }} Gql */

/** A bracket token (`(`, `)`, `{`, `}`): moves the nesting; true when `tok` was one.
 * @param {Gql} g @param {string} tok */
function gqlBracket(g, tok) {
  if (tok === "(" || tok === ")") g.parens = Math.max(0, g.parens + (tok === "(" ? 1 : -1));
  else if (g.parens > 0) return true;
  else if (tok === "{") {
    if (g.depth === 0) g.op ??= "query";
    g.depth += 1;
  } else if (tok === "}") {
    g.depth = Math.max(0, g.depth - 1);
    if (g.depth === 0) g.op = null;
  } else return false;
  return true;
}

/** One GraphQL token. @param {Gql} g @param {string} tok @param {string} next */
function gqlStep(g, tok, next) {
  if (gqlBracket(g, tok) || tok === ":") return;
  if (g.depth === 0) {
    g.op ??= tok.toLowerCase();
    g.hasMutation ||= g.op === "mutation";
  } else if (next !== ":" && ISSUE_MUTATIONS.has(tok)) {
    if (g.op === "mutation") g.mutationHit = tok;
    else if (g.op === "fragment") g.fragmentHit ??= tok;
  }
}

/** A `gh api` call that writes an issue, as a short form, or null. @param {string[]} args after `api` */
function apiIssueWrite(args) {
  const p = parseApi(args);
  const endpoint = p.endpoint ?? "";
  if (p.help) return null;
  if (endpoint === "graphql") {
    for (const f of p.fields) {
      const q = /^query=([\s\S]*)$/.exec(f.value)?.[1];
      if (q === undefined || (f.typed && q.startsWith("@"))) continue;
      const hit = graphqlIssueMutation(q);
      if (hit) return `gh api graphql ${hit}`;
    }
    return null;
  }
  if (!ISSUE_PATH_RE.test(endpoint)) return null;
  // Repeated -X: gh keeps the last, but its help does not say so (UNVERIFIED) — any write wins.
  const method = p.methods.length
    ? (p.methods.find((m) => WRITE_METHODS.has(m)) ?? null)
    : p.body
      ? "POST"
      : null;
  return method ? `gh api ${method} ${endpoint}` : null;
}

/** `gh issue` options that take no value (so the word after them is not consumed). */
const ISSUE_BOOL_OPTS = new Set(
  "-w --web -e --editor --list --checkout --comments --yes --edit-last --delete-last --create-if-none".split(
    " ",
  ),
);
/** Does one of `names` stand in `words` as a real option, not as the value of the option before
 * it? Read left to right; an option word with no `=` that is not known to take no value is
 * assumed to consume the next word (so `--body --help` stays a write). @param {string[]} words
 * @param {Set<string>} names */
function hasRealOption(words, names) {
  for (let i = 0; i < words.length; i++) {
    const w = words[i] ?? "";
    if (w === "--") return false;
    if (names.has(w)) return true;
    if (/^(?:-[A-Za-z]|--[^=]+)$/.test(w) && !ISSUE_BOOL_OPTS.has(w)) i++;
  }
  return false;
}
const HELP = new Set(["--help", "-h"]);
const DEVELOP_LIST = new Set(["--list", "-l"]);

/** The raw issue write in one segment's words, or null. @param {string[]} seg */
function segmentIssueWrite(seg) {
  const w = stripRunWords(seg);
  if (baseName(w[0] ?? "") !== "gh") return null;
  const sub = nextPositional(w, 1, GH_VALUE_FLAGS);
  if (w[sub] === "api") return apiIssueWrite(w.slice(sub + 1));
  if (w[sub] !== "issue") return null;
  const verb = w[nextPositional(w, sub + 1, GH_VALUE_FLAGS)] ?? "";
  if (!ISSUE_WRITE_VERBS.has(verb)) return null;
  const rest = w.slice(sub + 1);
  if (hasRealOption(rest, HELP)) return null;
  if (verb === "develop" && hasRealOption(rest, DEVELOP_LIST)) return null;
  return `gh issue ${verb}`;
}

/** Index of the first non-flag word from `from`, skipping gh's value flags. @param {string[]} w
 * @param {number} from @param {Set<string>} valueFlags */
function nextPositional(w, from, valueFlags) {
  let i = from;
  while (i < w.length && (w[i] ?? "").startsWith("-")) i += valueFlags.has(w[i] ?? "") ? 2 : 1;
  return i;
}

/** Does any segment write an issue without issuekit? Per segment (`&&`, `||`, `;`, `|`, `&`,
 * newline, `(`, `$(`, backtick), quote-aware, redirections left out wherever they stand:
 * `gh issue create|new|edit|comment|close|reopen|delete|lock|unlock|pin|unpin|transfer|develop`
 * (not `--help`/`-h`, not `develop --list`), a `gh api` write (a POST/PATCH/PUT/DELETE method, or a
 * body option with no method) on an issue REST path, or `gh api graphql` whose query runs an issue
 * mutation. Reads, `gh pr …`, other paths, quoted mentions and issuekit pass. See the LIMIT above.
 * Reads the reader's segments (`readShell` → `segs`), never the text.
 * @param {Seg[]} segs @returns {string | null} the matched form (e.g. `gh issue comment`), or null */
export function issueWriteIn(segs) {
  for (const seg of segs) {
    const hit = segmentIssueWrite(seg);
    if (hit) return hit;
  }
  return null;
}

/** The refusal both layers give, naming the issuekit command for each need.
 * @param {string} form what was matched @param {string} issuekitPath this install's issuekit.js */
export function rawIssueWriteDeny(form, issuekitPath) {
  const ik = `node '${issuekitPath.replace(/'/g, "'\\''")}'`;
  return (
    `Raw issue writes are refused for every agent (\`${form}\`): issuekit writes on an issue, ` +
    "building the text from fields with limits. Use instead: a step record → `issuekit record <N> " +
    "--kind <kind> --from-file <json>`; an attempt → `issuekit attempt <N> --result … --from-file " +
    "<json>`; a new issue → `issuekit new --title … --from-file <json>`; title or labels → " +
    "`issuekit patch <N> --title … --add-label …`; close → `issuekit close <N>` or `issuekit " +
    `resolve <N> --cause … --close\`. Call issuekit by its shipped path: \`${ik} …\`. A bare ` +
    "`issuekit` on PATH is NOT necessarily this one — an older copy shadows it on a machine that " +
    "installed it separately. If the repo lacks .issuekit.json, run the same path with `init` once " +
    "first. Reads (`gh issue view|list|status`, a `gh api` GET) are not refused."
  );
}
