/** Worktree creation (#125) — moved out of consequential.js (line cap) and re-exported by it, so
 * both layers import ONE definition from consequential.js. Its ONLY import is the tokenizer
 * sibling consequential.shell.js, the one the raw-issue-write matcher reads with. */
import { baseName, lexSegments, stripRunWords } from "./consequential.shell.js";

// `issuekit worktree <N>` is the ONLY way an agent makes a worktree; it spawns git inside node, so
// its own `worktree add` never reaches this matcher. Every hand-typed `git … worktree add` is
// refused, whatever branch shape it takes.
//
// Read with the shell tokenizer, per segment (`&&`, `||`, `;`, `|`, `&`, newline, `(`, `$(`,
// backtick), quote-aware: the executable after the run words (`rtk`, `command`, `env`, `VAR=x`,
// `sudo`, `timeout`, …) and a path (`/usr/bin/git`, `\git`) is `git`, git's global options are
// skipped (`git help git` SYNOPSIS, git 2.51: -C <path>, -c <name>=<value>, --git-dir,
// --work-tree, --namespace, --config-env — each also with its value as the next word), and the
// subcommand is `worktree add`. The ordinary wrappers that run a command given as words are read
// through: `sh|bash|zsh|dash -c <payload>` (the payload is read as a command, the same way),
// `eval <words>` (the words joined and read as a command) and `xargs [options] git …`. A heredoc
// fed to a shell on stdin (`bash <<EOF`) is read as commands by the tokenizer itself.
//
// NOT matched, on purpose: data. A quoted argument (`grep "git worktree add" f`), a heredoc body
// fed to a non-shell (`cat > f <<'EOF'`), an `echo`. LIMIT, accepted (same stance as the
// raw-issue-write matcher): a command held in a variable (`$G worktree add`), an alias, a shell
// function, a script file, `find -exec`, and a shell's `-c` payload built from an expansion are not
// seen. These gates stop drift, not a deliberate bypass.

/** git global options that take the NEXT word as their value. */
const GIT_VALUE_OPTS = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
]);
/** xargs options that take the NEXT word as their value (GNU and BSD). */
const XARGS_VALUE_OPTS =
  /^(?:-[EIJLRSPadns]|--(?:eof|replace|max-lines|max-args|max-procs|arg-file|delimiter|max-chars|process-slot-var))$/;
const SHELLS = new Set(["sh", "bash", "zsh", "dash"]);

/** The index after a run of options from `from`, `value` naming the ones that take the next word.
 * @param {string[]} w @param {number} from @param {(o: string) => boolean} value */
function skipOptions(w, from, value) {
  let i = from;
  for (let o = w[i] ?? ""; o.startsWith("-") && o !== "-"; o = w[i] ?? "") {
    if (o === "--") return i + 1;
    i += value(o) ? 2 : 1;
  }
  return i;
}

/** A shell's `-c` payload (`-c`, `-lc`, `-ec` …), or null. @param {string[]} args after the shell */
function shellPayload(args) {
  for (let i = 0; i < args.length; i++) {
    const o = args[i] ?? "";
    if (!o.startsWith("-") || o === "-" || o === "--") return null;
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(o)) return args[i + 1] ?? null;
    if (o === "-o" || o === "+o") i++;
  }
  return null;
}

/** Is this one segment's words a worktree add, directly or through a wrapper it runs?
 * @param {string[]} seg @param {number} depth wrapper nesting read so far @returns {boolean} */
function segmentAddsWorktree(seg, depth) {
  const w = stripRunWords(seg);
  const exe = baseName(w[0] ?? "");
  if (depth > 8) return false;
  if (exe === "git") {
    const sub = skipOptions(w, 1, (o) => GIT_VALUE_OPTS.has(o));
    return w[sub] === "worktree" && w[sub + 1] === "add";
  }
  if (SHELLS.has(exe)) {
    const payload = shellPayload(w.slice(1));
    return payload !== null && addsWorktree(payload, depth + 1);
  }
  if (exe === "eval") return addsWorktree(w.slice(1).join(" "), depth + 1);
  if (exe === "xargs")
    return segmentAddsWorktree(
      w.slice(skipOptions(w, 1, (o) => XARGS_VALUE_OPTS.test(o))),
      depth + 1,
    );
  return false;
}

// A command substitution (`$(…)`, backticks) inside double quotes or inside the body of a heredoc
// with an UNQUOTED delimiter still runs (bash(1) "Here Documents": no quoting in the delimiter →
// the body undergoes command substitution). The tokenizer reads those as data, so their bodies
// are pulled out here and read as commands. Single quotes, a quoted delimiter (`<<'EOF'`,
// `<<"EOF"`, `<<\EOF`) and a comment stay data.
const HEREDOC_RE = /^<<(-?)\s*(?:'([^']*)'|"([^"]*)"|(\\?)([^\s;&|<>()]+))/;

/** Index of the `)` closing a `$(` whose body starts at `from`, quote-aware; s.length if none.
 * @param {string} s @param {number} from @returns {number} */
function closeParen(s, from) {
  let depth = 1;
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (c === "'") i = s.indexOf("'", i + 1) === -1 ? s.length : s.indexOf("'", i + 1);
    else if (c === '"') i = scanExpanding(s, i + 1, true, []);
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return s.length;
}

/** Collect the substitution bodies of an expanding run from `from`: up to the closing `"` when
 * `dq`, else to the end (a heredoc body). Returns the index of the closing `"` (or s.length).
 * @param {string} s @param {number} from @param {boolean} dq @param {string[]} out @returns {number} */
function scanExpanding(s, from, dq, out) {
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (dq && c === '"') return i;
    else if (c === "$" && s[i + 1] === "(") {
      const end = closeParen(s, i + 2);
      out.push(s.slice(i + 2, end));
      i = end;
    } else if (c === "`") {
      let end = i + 1;
      while (end < s.length && s[end] !== "`") end += s[end] === "\\" ? 2 : 1;
      out.push(s.slice(i + 1, end));
      i = end;
    }
  }
  return s.length;
}

/** The heredoc bodies pending at the newline `nl`: expanding ones are scanned into `out`.
 * Returns the index of the last newline consumed. @param {string} s @param {number} nl
 * @param {{ delim: string, strip: boolean, expand: boolean }[]} docs @param {string[]} out */
function heredocBodies(s, nl, docs, out) {
  let at = nl + 1;
  for (const h of docs) {
    const lines = [];
    while (at <= s.length) {
      const e = s.indexOf("\n", at) === -1 ? s.length : s.indexOf("\n", at);
      const line = s.slice(at, e);
      at = e + 1;
      if ((h.strip ? line.replace(/^\t+/, "") : line) === h.delim) break;
      lines.push(line);
    }
    if (h.expand) scanExpanding(lines.join("\n"), 0, false, out);
  }
  return at - 1;
}

/** The last index of a part at `i` that is never expanded (an escape, single quotes, a comment,
 * `<<<`), or -1. @param {string} s @param {number} i @returns {number} */
function skipData(s, i) {
  const c = s[i];
  if (c === "\\") return i + 1;
  if (c === "'") return s.indexOf("'", i + 1) === -1 ? s.length : s.indexOf("'", i + 1);
  if (c === "#" && (i === 0 || /[\s;&|()]/.test(s[i - 1] ?? ""))) {
    const nl = s.indexOf("\n", i);
    return (nl === -1 ? s.length : nl) - 1;
  }
  return s.startsWith("<<<", i) ? i + 2 : -1;
}

/** Substitution bodies that run from double quotes and expanding heredoc bodies.
 * @param {string} s @returns {string[]} */
function quotedSubstitutions(s) {
  /** @type {string[]} */
  const out = [];
  /** @type {{ delim: string, strip: boolean, expand: boolean }[]} */
  let docs = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    const skip = skipData(s, i);
    const m = c === "<" ? HEREDOC_RE.exec(s.slice(i)) : null;
    if (skip !== -1) i = skip;
    else if (c === '"') i = scanExpanding(s, i + 1, true, out);
    else if (m) {
      const delim = m[2] ?? m[3] ?? m[5] ?? "";
      docs.push({ delim, strip: m[1] === "-", expand: m[5] !== undefined && !m[4] });
      i += m[0].length - 1;
    } else if (c === "\n" && docs.length) {
      i = heredocBodies(s, i, docs, out);
      docs = [];
    }
  }
  return out;
}

/** @param {string} cmd @param {number} depth @returns {boolean} */
function addsWorktree(cmd, depth) {
  if (depth > 8) return false;
  return (
    lexSegments(cmd).some((seg) => segmentAddsWorktree(seg, depth)) ||
    quotedSubstitutions(cmd).some((body) => addsWorktree(body, depth + 1))
  );
}

/** Does this command make a git worktree by hand? See the rule above.
 * @param {string} cmd @returns {boolean} */
export function isWorktreeAdd(cmd) {
  return addsWorktree(cmd, 0);
}

export const WORKTREE_ADD_DENY =
  "Worktrees are never made by hand. Use `issuekit worktree <N>` — it creates the issue's new " +
  "branch from the remote base in `../<repo>-<N>` — or `issuekit worktree <N> --branch <name>` " +
  "to check out an existing branch. A typed `git worktree add`, in any shape, is refused.";
