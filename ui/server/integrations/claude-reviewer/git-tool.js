// The Claude reviewer's read-only git tool (#272): the review prompts tell the reviewer to read
// `git diff` and `git log`, and it has no Bash. Only reading subcommands, no option that writes a
// file, runs a program or reads outside the repo, no secret file (named in an argument, or in the
// output of a repo-wide diff, log, show, status or ls-files: exclude pathspecs from the one policy in
// secret-files.js), and no shell: git is spawned with an argument array in the repo folder, in
// the reviewer's narrowed environment without GIT_* variables (also those that would turn the
// exclude pathspecs' magic off), and with every git setting that would start a program turned off.
import { spawn as nodeSpawn } from "node:child_process";
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { isSecretFile, secretPathspecs } from "./secret-files.js";

/** The in-process server's name and the tool's full name, as the SDK lists it. */
export const GIT_SERVER = "reviewer-git";
export const GIT_TOOL = `mcp__${GIT_SERVER}__git`;

/** The subcommands the reviewer may run. */
export const GIT_SUBCOMMANDS = ["diff", "log", "show", "status", "merge-base", "rev-parse", "ls-files", "blame"]; // prettier-ignore

/** Long options refused, also abbreviated (git takes a unique prefix) or with a value: they write a
 * file (--output*), run a program (--ext-diff, --textconv, --exec), read outside the repo
 * (--no-index, --git-dir, --work-tree, --contents, --ignore-revs-file, --exclude-from) or change
 * git's config (--config*). */
const REFUSED = ["--output", "--ext-diff", "--textconv", "--no-index", "--exec", "--git-dir", "--work-tree", "--contents", "--ignore-revs-file", "--exclude-from", "--config", "--namespace", "--super-prefix", "--open-files-in-pager", "--upload-pack"]; // prettier-ignore
/** Short options refused: -C (as the Design names it), -O<orderfile> and ls-files -X<file> read a
 * file, blame -S<revs-file> too (log/diff -S is the pickaxe search and stays allowed). */
const REFUSED_LETTERS = ["C", "O", "X"];
/** Short options whose glued rest is their value (`-n5`, `-L1,9:a.js`, `-Stext`). */
const VALUE_LETTERS = ["n", "L", "U", "M", "B", "G", "S", "l", "I"];
/** Options added before the caller's, so no diff driver or pager runs a program. */
const SAFE_FLAGS = { diff: ["--no-ext-diff", "--no-textconv"], log: ["--no-ext-diff", "--no-textconv"], show: ["--no-ext-diff", "--no-textconv"], blame: ["--no-textconv"] }; // prettier-ignore
/** The subcommands that take pathspecs and can return file names or content: each gets the secret
 * files excluded by pathspec, after a `--` when the caller gave none (a path the caller puts before
 * it then fails as a bad revision instead of escaping the exclusion). blame names one file and
 * rev-parse/merge-base take no pathspec: they keep the argument check only. */
const PATHSPEC_SUBCOMMANDS = ["diff", "log", "show", "status", "ls-files"];
/** The most characters of output the reviewer gets back from one call. */
const MAX_OUTPUT = 200_000;
const TIMEOUT_MS = 60_000;

/** Whether a long option (`--name` or `--name=value`) is refused, abbreviated or whole.
 * @param {string} arg */
function longRefused(arg) {
  const name = arg.split("=")[0] ?? arg;
  return arg !== "--" && REFUSED.some((o) => o.startsWith(name) || name.startsWith(o));
}

/** Whether a short option or a bundle of them is refused: a refused letter alone or in a bundle of
 * flags, blame's -S, or a bundle that is not plain letters (a value glued after a flag letter).
 * @param {string} sub @param {string} arg */
function shortRefused(sub, arg) {
  if (/^-\d+$/.test(arg)) return false;
  const first = arg[1] ?? "";
  const refused = sub === "blame" ? [...REFUSED_LETTERS, "S"] : REFUSED_LETTERS;
  if (refused.includes(first)) return true;
  if (arg.length === 2 || VALUE_LETTERS.includes(first)) return false;
  return !/^-[a-zA-Z]+$/.test(arg) || [...arg.slice(1)].some((c) => refused.includes(c));
}

/** Whether a short option or bundle asks for -L (alone, `-L…` or `-pL`): letters are read up to
 * the first one that takes a glued value. @param {string} arg */
function asksLineLog(arg) {
  for (const c of arg.slice(1)) {
    if (c === "L") return true;
    if (VALUE_LETTERS.includes(c) || !/[a-zA-Z]/.test(c)) return false;
  }
  return false;
}

/** Why one argument is refused, or "". @param {string} sub @param {string} arg @returns {string} */
function argRefusal(sub, arg) {
  // git refuses -L<range>:<file> together with the appended exclude pathspecs.
  if (PATHSPEC_SUBCOMMANDS.includes(sub) && /^-[^-]/.test(arg) && asksLineLog(arg))
    return `-L cannot be used here; use blame -L<range> <file> or log -p -- <file> instead`;
  const option = arg.startsWith("--") ? longRefused(arg) : arg.startsWith("-") && shortRefused(sub, arg); // prettier-ignore
  if (option) return `the option ${arg} is refused (it writes, runs a program or reads outside the repo)`; // prettier-ignore
  const file = arg.includes(":") ? arg.slice(arg.lastIndexOf(":") + 1) : arg;
  if (isSecretFile(file)) return `${arg} names a secret file; secret files are never read`;
  return "";
}

/** Why `args` cannot run, or null when they can. @param {string[]} args @returns {string | null} */
export function gitRefusal(args) {
  const [sub, ...rest] = args;
  if (!sub || !GIT_SUBCOMMANDS.includes(sub))
    return `git ${sub ?? ""} is refused: only ${GIT_SUBCOMMANDS.join(", ")} are allowed.`;
  for (const arg of rest) {
    const why = argRefusal(sub, arg);
    if (why) return `git ${sub} is refused: ${why}.`;
  }
  return null;
}

/** git settings that would start a program on a reading command, each turned off (#272 F3):
 * fsmonitor (status, diff), signature checks (gpg on log), hooks, submodule recursion (a git run in
 * the submodule with its own config), and every transport (a partial clone's lazy fetch). Filter
 * drivers have names only the repo's config knows: no git setting turns them all off, so two
 * layers keep them off. Fixed: the attributes that pick a driver are read from the empty tree
 * (GIT_ATTR_SOURCE, git(1) --attr-source), with no user or system attributes file, so neither the
 * work tree's .gitattributes nor the index's select one. Per name: filterOffFlags turns off each
 * driver the config names (this also covers .git/info/attributes, which git always reads). */
const SAFE_CONFIG = ["core.fsmonitor=false", "core.hooksPath=/dev/null", "log.showSignature=false", "diff.ignoreSubmodules=all", "status.submoduleSummary=false", "protocol.allow=never", "core.attributesFile=/dev/null"]; // prettier-ignore
/** git's empty tree (SHA-1): attributes read from it are none. */
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

/** The environment git runs with: the caller's (the reviewer's narrowed one, reviewerEnv) without
 * any GIT_* variable (a config, program or folder set from outside), plus no pager, no optional
 * lock (status would refresh the index), attributes from the empty tree and no system attributes.
 * @param {Record<string, string | undefined>} base @returns {Record<string, string>} */
export function gitEnv(base) {
  /** @type {Record<string, string>} */
  const env = {};
  for (const [k, v] of Object.entries(base))
    if (v !== undefined && !k.toUpperCase().startsWith("GIT_")) env[k] = v;
  return { ...env, GIT_PAGER: "cat", PAGER: "cat", GIT_OPTIONAL_LOCKS: "0", GIT_ATTR_SOURCE: EMPTY_TREE, GIT_ATTR_NOSYSTEM: "1" }; // prettier-ignore
}

/** The `-c` flags that turn off the filter drivers named in `names` (the NUL-separated output of
 * `git config --name-only --get-regexp ^filter\.`): no clean, smudge or process program runs (an
 * empty command is no filter), and none is required. @param {string} names @returns {string[]} */
export function filterOffFlags(names) {
  const drivers = new Set(
    names
      .split("\0")
      .map((k) => /^filter\.(.+)\.[^.]+$/i.exec(k.trim())?.[1])
      .filter((d) => d !== undefined),
  );
  return [...drivers].flatMap((d) => ["clean=", "smudge=", "process=", "required=false"].flatMap((s) => ["-c", `filter.${d}.${s}`])); // prettier-ignore
}

/** The full argv: git's own safe flags (`extra`: filterOffFlags), the subcommand, its safe flags,
 * the caller's, then for a pathspec subcommand the secret-file exclusions.
 * @param {string[]} args @param {string[]} [extra] @returns {string[]} */
export function gitArgv(args, extra = []) {
  const [sub = "", ...rest] = args;
  const safe = /** @type {Record<string, string[]>} */ (SAFE_FLAGS)[sub] ?? [];
  const tail = PATHSPEC_SUBCOMMANDS.includes(sub)
    ? [...(rest.includes("--") ? [] : ["--"]), ...secretPathspecs()]
    : [];
  const config = SAFE_CONFIG.flatMap((c) => ["-c", c]);
  return ["--no-pager", ...config, ...extra, sub, ...safe, ...rest, ...tail];
}

/** @typedef {{ spawn?: typeof nodeSpawn, env?: Record<string, string | undefined> }} GitDeps */
/** One git run: exit code (-1 could not start, -2 killed by a signal, e.g. the timeout), output
 * (cut at MAX_OUTPUT; `cut` says output was dropped) and error text.
 * @typedef {{ code: number, out: string, err: string, cut: boolean }} GitRun */

/** Spawn git once in `root`. @param {string[]} argv @param {string} root @param {GitDeps} deps
 * @returns {Promise<GitRun>} */
function spawnGit(argv, root, deps) {
  return new Promise((resolve) => {
    const env = gitEnv(deps.env ?? process.env);
    const child = (deps.spawn ?? nodeSpawn)("git", argv, { cwd: root, env, stdio: ["ignore", "pipe", "pipe"], timeout: TIMEOUT_MS }); // prettier-ignore
    let out = "";
    let err = "";
    let cut = false;
    child.stdout?.on("data", (b) => {
      if (out.length < MAX_OUTPUT) out += b;
      else cut = true;
    });
    child.stderr?.on("data", (b) => {
      err += b;
    });
    child.on("error", (e) => {
      resolve({ code: -1, out: "", err: e.message, cut });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? -2, out, err, cut: cut || out.length > MAX_OUTPUT });
    });
  });
}

/** The filter-driver read: `git config --get-regexp` exits 0 with names, or 1 with none. */
const DRIVERS_ARGV = ["--no-pager", "config", "--null", "--name-only", "--get-regexp", "^filter\\."]; // prettier-ignore

/** Why the filter-driver read cannot be trusted, or "": it did not start, was killed, exited
 * other than 0 or 1 (or 1 with output or an error text), or its output was cut. Then the command
 * does not run (#272 fix round 1). @param {GitRun} d @returns {string} */
function driversRefusal(d) {
  if (d.code === -1) return `git failed to start: ${d.err}`;
  const none = d.code === 1 && d.out === "" && d.err.trim() === "";
  if (d.cut || !(d.code === 0 || none))
    return `git is refused: the read of the repo's filter drivers failed (exit ${d.code}${d.cut ? ", output cut" : ""}): ${d.err.trim()}`.trim(); // prettier-ignore
  return "";
}

/** Run one allowed git command in `root`: its output, or the refusal or error as text. First the
 * filter drivers the repo's config names are read (a config read starts no program); a read that
 * fails refuses the command; else the command runs with them turned off. `deps.env` is the
 * environment to narrow (default this process's; the reviewer gives reviewerEnv); `spawn` is
 * injected by tests only.
 * @param {string[]} args @param {string} root @param {GitDeps} [deps] @returns {Promise<string>} */
export async function runGit(args, root, deps = {}) {
  const refused = gitRefusal(args);
  if (refused) return refused;
  const drivers = await spawnGit(DRIVERS_ARGV, root, deps);
  const untrusted = driversRefusal(drivers);
  if (untrusted) return untrusted;
  const { code, out, err } = await spawnGit(gitArgv(args, filterOffFlags(drivers.out)), root, deps); // prettier-ignore
  if (code === -1) return `git failed to start: ${err}`;
  const cut = out.length > MAX_OUTPUT ? `${out.slice(0, MAX_OUTPUT)}\n…(output cut at ${MAX_OUTPUT} characters)` : out; // prettier-ignore
  return code === 0 ? cut || "(no output)" : `git exited ${code}: ${err.trim()}\n${cut}`.trim();
}

/** The in-process MCP server with the one git tool, bound to `root`; git runs with `env` narrowed
 * (gitEnv), default this process's. @param {string} root
 * @param {Record<string, string | undefined>} [env] */
export function makeGitServer(root, env) {
  return createSdkMcpServer({
    name: GIT_SERVER,
    tools: [
      tool(
        "git",
        `Run one read-only git command in the repository under review. args[0] is the subcommand (${GIT_SUBCOMMANDS.join(", ")}), the rest its arguments, e.g. ["diff", "main...HEAD"], ["diff", "main...HEAD", "--", "src"] or ["log", "--oneline", "-20"]. Put paths after "--". log -L is refused: use ["blame", "-L1,40", "<file>"] or ["log", "-p", "--", "<file>"] instead. Secret files (env files, keys, credentials) are always left out. No shell. Options that write files, run programs or read outside the repository are refused.`,
        { args: z.array(z.string()).min(1).describe("The subcommand and its arguments.") },
        async ({ args }) => ({
          content: [{ type: "text", text: await runGit(args, root, { env }) }],
        }),
      ),
    ],
  });
}
