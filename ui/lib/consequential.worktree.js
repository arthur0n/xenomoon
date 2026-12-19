/** Worktree creation (#125) — moved out of consequential.js (line cap) and re-exported by it, so
 * both layers import ONE definition from consequential.js. It reads segments only (#138): the
 * reader shell-read.js alone sees the text. `gitArgs` / `gitReadings` (pure segment helpers) live
 * here and consequential.js imports them; git's global options are read by remote-write.js
 * `gitOptionKind`, the one reading of them (#140). */
import { baseName, stripRunWords } from "./shell-read.js";
import { gitOptionKind } from "./remote-write.js";

/** @typedef {import("./shell-read.js").Seg} Seg */

/** Every reading of a git segment's words from its subcommand on, git's global options skipped
 * (`gitOptionKind`: a value option takes the next word, an attached or flag one does not); none
 * when the executable is not git. An option git's documentation does not hold may take the next
 * word or not, so both readings are kept, the flag one first: an option this reader does not know
 * never hides a commit or a push (`git --new-opt x commit`). At most 4 unknown options branch.
 * @param {Seg} seg @returns {string[][]} */
export function gitReadings(seg) {
  const w = stripRunWords(seg);
  if (baseName(w[0] ?? "") !== "git") return [];
  /** @type {string[][]} */
  const out = [];
  /** @type {{ i: number, n: number }[]} */
  const todo = [{ i: 1, n: 0 }];
  for (let t = todo.shift(); t; t = todo.shift()) {
    let { i } = t;
    for (let o = w[i] ?? ""; o.startsWith("-") && o !== "-"; o = w[i] ?? "") {
      if (o === "--") {
        i += 1;
        break;
      }
      const kind = gitOptionKind(o);
      if (kind === null && t.n < 4) todo.push({ i: i + 2, n: t.n + 1 });
      i += kind === "value" ? 2 : 1;
    }
    out.push(w.slice(i));
  }
  return out;
}

/** A git segment's words from its subcommand on (the first of `gitReadings`), or null when the
 * executable is not git. @param {Seg} seg @returns {string[] | null} */
export const gitArgs = (seg) => gitReadings(seg)[0] ?? null;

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
// through: `sh|bash|zsh|dash -c <payload>` and `eval <words>` (opened by the reader itself), and
// `xargs [options] git …`. A heredoc fed to a shell on stdin (`bash <<EOF`) is read as commands by
// the reader; a substitution that runs from double quotes or an expanding heredoc body comes from
// the reader's `readShell` → `subst`.
//
// NOT matched, on purpose: data. A quoted argument (`grep "git worktree add" f`), a heredoc body
// fed to a non-shell (`cat > f <<'EOF'`), an `echo`. LIMIT, accepted (same stance as the
// raw-issue-write matcher): a command held in a variable (`$G worktree add`), an alias, a shell
// function, a script file, `find -exec`, and a shell's `-c` payload built from an expansion are not
// seen. These gates stop drift, not a deliberate bypass.

/** xargs options that take the NEXT word as their value (GNU and BSD). */
const XARGS_VALUE_OPTS =
  /^(?:-[EIJLRSPadns]|--(?:eof|replace|max-lines|max-args|max-procs|arg-file|delimiter|max-chars|process-slot-var))$/;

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

/** Is this one segment's words a worktree add, directly or through `xargs`?
 * @param {Seg} seg @param {number} depth xargs nesting read so far @returns {boolean} */
function segmentAddsWorktree(seg, depth) {
  if (depth > 8) return false;
  const git = gitReadings(seg);
  if (git.length) return git.some((a) => a[0] === "worktree" && a[1] === "add");
  const w = stripRunWords(seg);
  if (baseName(w[0] ?? "") !== "xargs") return false;
  return segmentAddsWorktree(
    w.slice(skipOptions(w, 1, (o) => XARGS_VALUE_OPTS.test(o))),
    depth + 1,
  );
}

/** Does any of these segments make a git worktree by hand? Pass the reader's segments AND the
 * segments of the substitutions that run from double quotes or expanding heredoc bodies
 * (`readShell` → `segs` + `subst`). @param {Seg[]} segs @returns {boolean} */
export function worktreeAddIn(segs) {
  return segs.some((seg) => segmentAddsWorktree(seg, 0));
}

export const WORKTREE_ADD_DENY =
  "Worktrees are never made by hand. Use `issuekit worktree <N>` — it creates the issue's new " +
  "branch from the remote base in `../<repo>-<N>` — or `issuekit worktree <N> --branch <name>` " +
  "to check out an existing branch, or `issuekit worktree <N> --at <sha>` for a detached " +
  "worktree at a commit (Proof). A typed `git worktree add`, in any shape, is refused; " +
  "remove a worktree with `git worktree remove <folder>`.";
