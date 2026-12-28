/** What a shell command writes, for the framework-code check (#299, framework-code.js): the
 * folders and files it changes on this machine, and the GitHub repos it writes to. Read from the
 * one shell reader's commands (`lexCommands`), each in the folder it runs in (`folderAt`).
 * It reads the command, not what a program does: a file a script writes, or a path kept in a
 * variable, is not seen. Pure, apart from the home folder for `~`. */
import os from "node:os";
import path from "node:path";
import { ghNamedRepos, normRepo } from "./consequential.js";
import { gitMutates } from "./consequential.read.js";
import { repoFromUrl } from "./framework-remote.js";
import { gitOptionKind, gitVerb, isOwnerOnlyGhWrite, isPushVerb } from "./remote-write.js";
import { baseName, lexCommands, stripRunWords } from "./shell-read.js";
import { folderAt } from "./shell-read.cmd.js";

/** What one command writes. `paths`: folders and files changed here (absolute). `ghHere`: folders
 * a gh write runs in with no repo named (gh writes to that folder's repo). `repos`: the GitHub
 * repos (`owner/name`) a gh write, a push URL or a remote URL names, in any form; null when a gh
 * write names one that cannot be read, or none (GraphQL, an api path with no repo). `frameworkFix`: it runs
 * `issuekit framework-fix`, which changes the framework wherever it is run from.
 * @typedef {{ paths: string[], ghHere: string[], repos: (string | null)[], frameworkFix: boolean }} Writes */

/** @typedef {import("./shell-read.js").Cmd} Cmd @typedef {import("./shell-read.js").Seg} Seg */

/** File commands and what they write. "all": every operand and every attached option value
 * (`mv` removes its sources and writes its target, `-t<dir>` too). "dest": the `-t` /
 * `--target-directory` folder, else the last operand. "last": the last operand (rsync).
 * "unsure": the paths cannot be named from the words (`patch` reads its target from the diff,
 * `tar`/`unzip` extract), so the folder it runs in, every operand and every option value count. */
/** @type {Record<string, "all" | "dest" | "last" | "unsure">} */
const FILE_WRITERS = {
  rm: "all",
  rmdir: "all",
  unlink: "all",
  touch: "all",
  mkdir: "all",
  chmod: "all",
  chown: "all",
  truncate: "all",
  tee: "all",
  mv: "all",
  cp: "dest",
  ln: "dest",
  install: "dest",
  rsync: "last",
  patch: "unsure",
  tar: "unsure",
  unzip: "unsure",
};
/** A git config key whose value is a remote's URL, and one whose middle is a URL (`insteadOf`). */
const REMOTE_URL_KEY = /^remote\..+\.(?:push)?url$/i;
const INSTEAD_OF_KEY = /^url\.(.+)\.(?:push)?insteadof$/i;
/** Editors that write a file in place behind `-i`. */
const IN_PLACE = new Set(["sed", "perl"]);
/** git verbs that change a repo beyond `gitMutates` (consequential.read.js). */
const GIT_WRITES = new Set(["add", "update-ref", "notes"]);
/** issuekit verbs that change the repo of the folder they run in. */
const ISSUEKIT_WRITES = new Set(["commit", "push", "pr", "promote", "worktree", "cleanup"]);
/** An output redirection that writes its file operand. */
const OUT_REDIR = /^(?:\d*>>?|&>>?|>\|)$/;
/** A GitHub API path that names a repo. */
const API_REPO = /^\/?repos\/([^/\s]+)\/([^/\s?]+)/;

/** `p` as an absolute path from `dir`, with a leading `~` read as the home folder.
 * @param {string} dir @param {string} p */
function at(dir, p) {
  if (p === "~" || p.startsWith("~/")) return path.join(os.homedir(), p.slice(1));
  return path.resolve(dir, p);
}

/** @returns {Writes} */
const none = () => ({ paths: [], ghHere: [], repos: [], frameworkFix: false });

/** Global options that move the folder a git call acts on. */
const GIT_DIR_OPTS = ["-C", "--git-dir", "--work-tree"];

/** The folder a git call acts on: `dir`, moved by `-C`, `--git-dir` and `--work-tree`.
 * @param {string[]} args the words after `git` @param {string} dir */
function gitFolder(args, dir) {
  let d = dir;
  for (let i = 0; (args[i] ?? "").startsWith("-"); i++) {
    const a = args[i] ?? "";
    const [name = "", value] = a.split(/=(.*)/s);
    if (GIT_DIR_OPTS.includes(a)) d = at(d, args[++i] ?? "");
    else if (value !== undefined && GIT_DIR_OPTS.includes(name)) d = at(d, value);
    else if (gitOptionKind(a) === "value") i++;
  }
  return d;
}

/** The URL a git config entry names: a `remote.<name>.url` value, or the URL of a
 * `url.<URL>.insteadOf` key; "" for any other key. @param {string} key @param {string} value */
const configUrl = (key, value) =>
  REMOTE_URL_KEY.test(key) ? value : (INSTEAD_OF_KEY.exec(key)?.[1] ?? "");

/** Every remote URL a git call sets or pushes to: the URLs of a push and of `remote add|set-url`,
 * the `-c key=value` entries and the key and value of `git config`. A named remote is not resolved:
 * since a session can never set one to the framework repo, a named remote points there only when
 * it was set outside a session. @param {string[]} args the words after `git`
 * @param {{ verb: string, rest: string[] } | null} v @returns {string[]} */
function gitUrls(args, v) {
  /** @type {string[]} */
  const urls = [];
  args.forEach((a, i) => {
    const [key = "", value = ""] = (a === "-c" ? (args[i + 1] ?? "") : "").split(/=(.*)/s);
    urls.push(configUrl(key, value));
  });
  if (!v) return urls;
  // Not by word position: an option may stand before the subcommand (`git remote -v add …`).
  const remote = v.verb === "remote" && v.rest.some((w) => w === "add" || w === "set-url");
  const config = v.verb === "config" && v.rest.some((w) => configUrl(w, "x") !== "");
  if (remote || config || isPushVerb(v.verb, v.rest)) urls.push(...v.rest);
  if (config) urls.push(...v.rest.map((w) => INSTEAD_OF_KEY.exec(w)?.[1] ?? ""));
  return urls;
}

/** A git call: the repo folder it changes, and the repos its remote URLs name (`gitUrls`). An
 * unreadable verb counts as a write.
 * @param {string[]} args the words after `git` @param {string} dir @param {Writes} out */
function gitCall(args, dir, out) {
  const v = gitVerb(args);
  const push = !!v && isPushVerb(v.verb, v.rest);
  if (!v || push || GIT_WRITES.has(v.verb) || gitMutates(["git", ...args]))
    out.paths.push(gitFolder(args, dir));
  for (const word of gitUrls(args, v)) {
    const w = word.replace(/^--repo=/, ""); // a push's repo given as an option
    const repo = /[:/]/.test(w) ? repoFromUrl(w) : null;
    if (repo) out.repos.push(repo);
  }
}

/** A name as `owner/name`, or null when it cannot be read (an expansion). @param {string} w */
const repoOf = (w) => (/[$`]/.test(w) ? null : normRepo(w));

/** The repo a `gh api` endpoint (its first word after `api`, a path or a full URL) names: the
 * repo, "here" for gh's `{owner}/{repo}` (the folder's or GH_REPO's repo), null when it names
 * none that can be read (GraphQL, a path with no repo). @param {string} endpoint */
function apiTarget(endpoint) {
  const m = API_REPO.exec(endpoint.replace(/^https?:\/\/[^/]+\//, ""));
  if (!m) return null;
  return m[1] === "{owner}" && m[2] === "{repo}" ? "here" : repoOf(`${m[1]}/${m[2]}`);
}

/** A gh call that writes what only the owner may (remote-write.js `isOwnerOnlyGhWrite`: issues
 * and labels pass). EVERY target it may write is collected, none hides another: each name of
 * consequential.js `ghNamedRepos` (the repo flag, `GH_REPO`, every PR URL), the `gh api`
 * endpoint's repo, each repo word or URL of `gh repo`, and the folder it runs in. A name that
 * cannot be read is null. The caller refuses when ANY of them is the framework or null.
 * @param {Seg} seg the command, run words included @param {Seg[]} segs every command of the text
 * @param {string} dir @param {Writes} out */
function ghCall(seg, segs, dir, out) {
  const args = stripRunWords(seg).slice(1);
  if (!isOwnerOnlyGhWrite(args)) return;
  const { path: words, named } = ghNamedRepos(seg, segs);
  out.repos.push(...named);
  out.ghHere.push(dir);
  if (words[0] === "api") {
    const target = apiTarget(words[1] ?? "");
    if (target !== "here") out.repos.push(target);
  }
  if (words[0] === "repo")
    for (const w of words.slice(2)) if (w.includes("/") || /[$`]/.test(w)) out.repos.push(repoOf(w)); // prettier-ignore
}

/** An issuekit call (its verb after `issuekit` or `node …/issuekit.js`): `framework-fix` anywhere,
 * or a verb that changes the repo of `dir`. @param {string[]} args the words after it
 * @param {string} dir @param {Writes} out */
function issuekitCall(args, dir, out) {
  const verb = args.find((a) => !a.startsWith("-")) ?? "";
  if (verb === "framework-fix") out.frameworkFix = true;
  else if (ISSUEKIT_WRITES.has(verb)) out.paths.push(dir);
}

/** The words after the command, split as the tools read them: `--` ends the options; every other
 * word that starts with `-` (and is not `-` alone) is an option word.
 * @param {string[]} argv @returns {{ operands: string[], options: { word: string, next: string }[] }} */
function splitArgs(argv) {
  /** @type {string[]} */ const operands = [];
  /** @type {{ word: string, next: string }[]} */ const options = [];
  let ended = false;
  argv.slice(1).forEach((a, i) => {
    if (!ended && a === "--") ended = true;
    else if (!ended && a.startsWith("-") && a !== "-")
      options.push({ word: a, next: argv[i + 2] ?? "" }); // prettier-ignore
    else operands.push(a);
  });
  return { operands, options };
}

/** The value an option word may carry attached: after `=` of a long one (`--directory=x`), the
 * rest after the first letter of a short one (`-Cx`, `-tx`). A separate value is an operand.
 * @param {string} word */
const attachedValue = (word) =>
  word.startsWith("--") ? word.slice(word.indexOf("=") + 1 || word.length) : word.slice(2);

/** The target folder of cp/ln/install/mv: `--target-directory[=]<dir>` or a short `t`
 * (`-t <dir>`, `-t<dir>`, `-rt <dir>`); "" when none. rsync has no such option.
 * @param {{ word: string, next: string }[]} options */
function targetDir(options) {
  for (const { word, next } of options) {
    if (word === "--target-directory") return next;
    if (word.startsWith("--target-directory=")) return word.slice(19);
    const t = word.startsWith("--") ? -1 : word.indexOf("t");
    if (t > 0) return word.slice(t + 1) || next;
  }
  return "";
}

/** The files a file command writes (FILE_WRITERS, an in-place editor, dd's `of=`).
 * @param {string} head @param {string[]} argv @param {string} dir @returns {string[]} */
function fileWrites(head, argv, dir) {
  const { operands, options } = splitArgs(argv);
  const kind = FILE_WRITERS[head];
  const inPlace = IN_PLACE.has(head) && options.some(({ word }) => /^-[A-Za-z]*i/.test(word) || word.startsWith("--in-place")); // prettier-ignore
  const every = [...operands, ...options.map(({ word }) => attachedValue(word)).filter(Boolean)];
  /** @type {string[]} */ let hit = [];
  if (kind === "all" || inPlace) hit = every;
  else if (kind === "unsure") hit = [dir, ...every];
  else if (kind === "dest") hit = [targetDir(options) || (operands.at(-1) ?? "")];
  else if (kind === "last") hit = operands.slice(-1);
  else if (head === "dd") hit = operands.filter((w) => w.startsWith("of=")).map((w) => w.slice(3));
  return hit.filter(Boolean).map((w) => at(dir, w));
}

/** One command in folder `dir`: its redirections and its argv (run words dropped).
 * @param {Cmd} cmd @param {Seg[]} segs every command of the text @param {string} dir
 * @param {Writes} out */
function readCmd(cmd, segs, dir, out) {
  cmd.words.forEach((w, i) => {
    const file = cmd.words[i + 1];
    if (w.redir && !w.dup && OUT_REDIR.test(w.text) && file?.operand && !file.expand)
      out.paths.push(at(dir, file.text));
  });
  const argv = stripRunWords(cmd.argv);
  const head = baseName(argv[0] ?? "");
  if (head === "git") gitCall(argv.slice(1), dir, out);
  else if (head === "gh") ghCall(cmd.argv, segs, dir, out);
  else if (head === "issuekit") issuekitCall(argv.slice(1), dir, out);
  else if (head === "node" && /^issuekit(\.js)?$/.test(baseName(argv[1] ?? "")))
    issuekitCall(argv.slice(2), dir, out);
  else out.paths.push(...fileWrites(head, argv, dir));
}

/** Where one command moves the shell's folder, as written: null when it does not move it. Throws
 * when the folder cannot be read from the words (an expansion, an option, `cd -`, `popd`, a
 * `pushd` with no folder). @param {Cmd} cmd @returns {string | null} */
function moveTarget(cmd) {
  const argv = stripRunWords(cmd.argv);
  const i = ["builtin", "command"].includes(argv[0] ?? "") ? 1 : 0;
  const head = argv[i] ?? "";
  if (head === "popd") throw new Error("popd");
  if (head !== "cd" && head !== "pushd") return null;
  const args = argv.slice(i + 1);
  if (!args.length && head === "cd") return "~";
  const to = args[0] ?? "";
  if (args.length !== 1 || to.startsWith("-") || /[$`*?[\]{}]|^~[^/]/.test(to))
    throw new Error("unread folder");
  return to;
}

/** Every folder command `k` may run in when `folderAt` cannot tell: `cwd`, and each earlier folder
 * change of its own shell applied or not. Throws when a change cannot be read (`moveTarget`).
 * @param {Cmd[]} cmds @param {number} k @param {string} cwd @returns {string[]} */
function possibleFolders(cmds, k, cwd) {
  const groups = cmds[k]?.groups ?? [];
  let dirs = [cwd];
  for (const cmd of cmds.slice(0, k)) {
    if (!cmd.groups.every((g, n) => groups[n] === g)) continue;
    const to = moveTarget(cmd);
    if (to !== null) dirs = [...new Set([...dirs, ...dirs.map((d) => at(d, to))])];
  }
  return dirs;
}

/** Everything `command`, run in the folder `cwd` (absolute), writes. A command whose folder the
 * reader cannot follow is read in every folder it may run in (`possibleFolders`) when it writes
 * there. Throws when the reader cannot read the command or such a folder.
 * @param {string} command @param {string} cwd @returns {Writes} */
export function commandWrites(command, cwd) {
  const out = none();
  const cmds = lexCommands(command);
  const segs = cmds.map((c) => c.argv);
  cmds.forEach((cmd, k) => {
    const known = folderAt(cmds, k).dir;
    const probe = none();
    if (known === null) readCmd(cmd, segs, cwd, probe);
    const here = probe.paths.length > 0 || probe.ghHere.length > 0;
    const dirs = known !== null ? [at(cwd, known)] : here ? possibleFolders(cmds, k, cwd) : [cwd];
    for (const dir of dirs) readCmd(cmd, segs, dir, out);
  });
  return out;
}
