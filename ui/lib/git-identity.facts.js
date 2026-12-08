/** Git's facts for the identity guard (#140), the impure side: what git's config says in ONE folder
 * (the emails a commit would use, the remotes' push addresses after URL rewrites, the remote a bare
 * `git push` uses), read with an injected runner so the pure checks in git-identity.js stay pure. */
import { spawnSync } from "node:child_process";
import process from "node:process";

/** @typedef {import("./git-identity.js").FolderFacts} FolderFacts */
/** @typedef {{ status: number | null, stdout: string, stderr: string }} RunResult */
/** @typedef {(file: string, args: string[], opts: { cwd: string, env?: NodeJS.ProcessEnv }) => RunResult} GitRun */

const TIME_LIMIT_MS = 5000;
/** The config keys read, as git canonicalises them (`git help config`, --regexp: section and
 * variable lowercased, subsection kept). */
const KEYS =
  "^((user|author|committer)\\.email|remote\\.pushdefault|remote\\..*\\.(url|pushurl)|branch\\..*\\.(remote|pushremote)|alias\\..*|http\\.(.*\\.)?extraheader)$";

/** The default runner: git itself, no shell, with a time limit. A spawn error or a timeout gives
 * `status: null` and the error as stderr. @type {GitRun} */
export function runGit(file, args, { cwd, env = process.env }) {
  const r = spawnSync(file, args, { cwd, env, encoding: "utf8", timeout: TIME_LIMIT_MS });
  if (r.error) return { status: null, stdout: "", stderr: r.error.message };
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** git's first stderr line, short. @param {RunResult} r */
const said = (r) => (r.stderr.trim().split("\n")[0] ?? "").slice(0, 200);

/** `git config -z --get-regexp` output as key → last value (a later file overrides an earlier one).
 * @param {string} out @returns {Map<string, string>} */
function parseConfig(out) {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const entry of out.split("\0")) {
    if (!entry) continue;
    const nl = entry.indexOf("\n");
    map.set(nl === -1 ? entry : entry.slice(0, nl), nl === -1 ? "" : entry.slice(nl + 1));
  }
  return map;
}

/** Remote names from the config keys `remote.<name>.url` / `remote.<name>.pushurl`. @param {Map<string, string>} cfg */
function remoteNames(cfg) {
  /** @type {Set<string>} */
  const names = new Set();
  for (const k of cfg.keys()) {
    const m = /^remote\.(.+)\.(url|pushurl)$/.exec(k);
    if (m?.[1]) names.add(m[1]);
  }
  return [...names];
}

/** The remote a bare `git push` uses on `branch`: `branch.<name>.pushRemote`, else
 * `remote.pushDefault`, else `branch.<name>.remote` (`git help config`, both keys), else `origin`
 * (`git help push`: "If the configuration is missing, it defaults to origin"). Detached HEAD
 * (no branch): null, git's docs name no rule for it. @param {Map<string, string>} cfg @param {string | null} branch */
function defaultRemoteOf(cfg, branch) {
  if (branch === null) return null;
  return (
    cfg.get(`branch.${branch}.pushremote`) ??
    cfg.get("remote.pushdefault") ??
    cfg.get(`branch.${branch}.remote`) ??
    "origin"
  );
}

/** The git facts of the folder `dir` (absolute), or why there are none: not a git repository, or
 * git failed. Each remote's push addresses come from `git remote get-url --push --all`, which
 * applies insteadOf / pushInsteadOf (`git help remote`, get-url); `pushUrlCount` > 1 means git
 * pushes to several addresses.
 * @param {string} dir @param {GitRun} [run] @returns {FolderFacts | { why: string }} */
export function readGitFacts(dir, run = runGit) {
  const head = run("git", ["symbolic-ref", "-q", "--short", "HEAD"], { cwd: dir });
  if (head.status !== 0 && head.status !== 1)
    return { why: `${dir} is not a git repository git can read (${said(head)})` };
  const branch = head.status === 0 ? head.stdout.trim() : null;
  const conf = run("git", ["config", "-z", "--get-regexp", KEYS], { cwd: dir });
  if (conf.status !== 0 && conf.status !== 1)
    return { why: `git config cannot be read in ${dir} (${said(conf)})` };
  const cfg = parseConfig(conf.stdout);
  /** @type {FolderFacts["remotes"]} */
  const remotes = {};
  for (const name of remoteNames(cfg)) {
    const r = run("git", ["remote", "get-url", "--push", "--all", name], { cwd: dir });
    if (r.status !== 0)
      return { why: `the push address of the remote ${name} cannot be read (${said(r)})` };
    const urls = r.stdout.split("\n").filter(Boolean);
    remotes[name] = { url: urls[0] ?? "", pushUrl: null, pushUrlCount: urls.length };
  }
  const email = (/** @type {string} */ k) => cfg.get(k) ?? "";
  return {
    email: { user: email("user.email"), author: email("author.email"), committer: email("committer.email") }, // prettier-ignore
    remotes,
    defaultRemote: defaultRemoteOf(cfg, branch),
    aliases: aliasesOf(cfg),
    extraHeader: [...cfg.keys()].find((k) => k.startsWith("http.")) ?? null,
  };
}

/** The aliases in force, name → value (`alias.<name>`, the name as git lowercases it).
 * @param {Map<string, string>} cfg @returns {Record<string, string>} */
function aliasesOf(cfg) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const [k, v] of cfg) if (k.startsWith("alias.")) out[k.slice("alias.".length)] = v;
  return out;
}
