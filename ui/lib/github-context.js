/** One resolver of a project's GitHub context (#140): which folder's settings apply, which git
 * checkout and repo the code action targets, and which repo holds the issues. Node builtins and
 * ui/lib only (hooks import it); it runs no process itself: the `.issuekit.json` lookup and the
 * gh/git fallback are injected by the caller, so each keeps its own runner and timeout. */
import { codeChild, findWorkspace, githubSlug, projectRepos, workspaceChild } from "./workspace.js";
import { readGithubSettings, resolveProjectDir } from "./project-settings.js";
import { realPathOr } from "./project-paths.js";
import { parseIssueRef } from "./issue-ref.js";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** @typedef {import("./project-settings.js").GithubSettings} GithubSettings */
/** A found `.issuekit.json`: its folder and parsed content (issuekit-lib `findConfig` shape).
 * @typedef {{ dir: string, cfg?: { repo?: string } }} FoundConfig */
/** `config`: the caller's `.issuekit.json` lookup from a folder (issuekit-lib `findConfig` or
 * `projectConfig`); it THROWS on a broken file. `remoteRepo`: `owner/name` of the checkout at a
 * dir from gh or git, or null; omitted, a repo no file names stays null. `projectDir`: the bound
 * folder of a cwd; defaults to project-settings `resolveProjectDir` ("" = none).
 * @typedef {{ config: (dir: string) => FoundConfig | null,
 *   remoteRepo?: (dir: string) => string | null,
 *   projectDir?: (cwd: string) => string }} GithubContextDeps */
/** @typedef {{ settingsDir: string | null, codeDir: string | null, codeRepo: string | null,
 *   issuesRepo: string | null, github: GithubSettings | null }} GithubContext */

/** The code repo of a workspace child, in issuekit's order (`workspaceRepo`): the child's OWN
 * `.issuekit.json` repo, else the manifest `remote` (GitHub), else the checkout's remote.
 * @param {import("./workspace.js").Workspace} ws @param {string} childDir @param {string} remote
 * @param {GithubContextDeps} deps @returns {string | null} */
function childRepo(ws, childDir, remote, deps) {
  const c = deps.config(childDir);
  const own = c && workspaceChild(ws, c.dir)?.dir === childDir;
  const named = own ? c.cfg?.repo : githubSlug(remote);
  return named ?? deps.remoteRepo?.(childDir) ?? null;
}

/** The GitHub context of `cwd` (an absolute path). THROWS, naming the file, when the workspace
 * manifest, the settings file, its `github` block or a `.issuekit.json` exists but is broken:
 * an explicit binding is never replaced by another repo or by "no block".
 * @param {string} cwd @param {GithubContextDeps} deps @returns {GithubContext} */
export function resolveGithubContext(cwd, deps) {
  const real = realPathOr(cwd, (p) => path.resolve(p));
  const ws = findWorkspace(real);
  if (ws) {
    const child = codeChild(ws, real);
    const codeRepo = child ? childRepo(ws, child.dir, child.remote, deps) : null;
    return withSettings(ws.root, child ? child.dir : null, codeRepo);
  }
  const settingsDir = (deps.projectDir ?? resolveProjectDir)(real) || null;
  const codeDir = settingsDir ?? real;
  const codeRepo = deps.config(real)?.cfg?.repo ?? deps.remoteRepo?.(codeDir) ?? null;
  return withSettings(settingsDir, codeDir, codeRepo);
}

/** The repos of the project at `dir` that keep their own issue lists (#265): the workspace's
 * children (`projectRepos`), or none outside a workspace, in a workspace of fewer than two repos,
 * or when the settings name one shared list (`github.issuesRepo`, kept as before). THE one reader: the tasks feature, the tools and
 * issuekit call it. THROWS on a broken manifest or settings file, and when a repo's name is only
 * digits: its key `12#3` and its branch `fix/12-3-…` could not be told from an issue number.
 * @param {string} dir @returns {{ name: string, slug: string | null }[]} */
export function ownListRepos(dir) {
  const ws = findWorkspace(realPathOr(dir, (p) => path.resolve(p)));
  if (!ws || readGithubSettings(ws.root)?.issuesRepo) return [];
  const repos = projectRepos(dir);
  if (repos.length < 2) return []; // one repo: no keys, every caller as before
  const digits = repos.find((r) => /^\d+$/.test(r.name));
  if (digits)
    throw new Error(`${ws.file}: repo "${digits.name}" is named with digits only, so an issue key ${digits.name}#N and its branch could not be told from an issue number: rename it (a letter in the name is enough)`); // prettier-ignore
  return repos;
}

/** The home (`owner/name`) of repo key `key` (`x#12`) in the project at `dir`: the GitHub repo of
 * that one of ownListRepos; null for a bare number, or a repo the project does not list or that has
 * no GitHub remote; null too when more than one repo has that name (the manifest check refuses
 * names that differ only in case, so no first match is ever taken). THROWS as ownListRepos.
 * @param {string | number} key @param {string} dir @returns {string | null} */
export function homeOfKey(key, dir) {
  const ref = parseIssueRef(key);
  if (!ref?.repo) return null;
  const hits = ownListRepos(dir).filter((r) => r.name === ref.repo);
  return hits.length === 1 ? (hits[0]?.slug ?? null) : null;
}

/** The names of ownListRepos, or none when its manifest or settings cannot be read (a repo key is
 * then refused as "not a multi-repo project", a bare number goes on as before).
 * @param {string} dir @returns {string[]} */
export function ownListRepoNames(dir) {
  try {
    return ownListRepos(dir).map((r) => r.name);
  } catch {
    return [];
  }
}

/** @param {string | null} settingsDir @param {string | null} codeDir
 * @param {string | null} codeRepo @returns {GithubContext} */
function withSettings(settingsDir, codeDir, codeRepo) {
  const github = settingsDir ? readGithubSettings(settingsDir) : null;
  const issuesRepo = github?.issuesRepo ?? codeRepo;
  return { settingsDir, codeDir, codeRepo, issuesRepo, github };
}

/** True only when both repos are known and differ. Compared case-insensitively: GitHub resolves
 * owner and repo names regardless of case (`gh api repos/CLI/CLI` answers `cli/cli`).
 * @param {Pick<GithubContext, "codeRepo" | "issuesRepo">} ctx @returns {boolean} */
export function issuesRepoDiffers(ctx) {
  const { codeRepo, issuesRepo } = ctx;
  return !!codeRepo && !!issuesRepo && codeRepo.toLowerCase() !== issuesRepo.toLowerCase();
}

/** How a commit subject names its issue: `hash` = `(#56)`, `words` = `(issue 56)`.
 * @typedef {"hash" | "words"} IssueRefForm */

/** The one rule for which form a project's commits use. `words` when the `github` block sets
 * `issuesRepo` and it is not the code repo: on the code repo's GitHub page `#56` links to that
 * repo's own issue 56, and `owner/repo#56` would write the tracker's name into its history.
 * `words` also when `issuesRepo` is set and the code repo is UNKNOWN (`codeRepo` null): that side
 * can write neither a wrong link nor the tracker's name. `hash` with no block, no `issuesRepo`, or
 * `issuesRepo` equal to the code repo (case-insensitive).
 * @param {Pick<GithubContext, "codeRepo" | "github">} ctx @returns {IssueRefForm} */
export function issueRefForm(ctx) {
  const issuesRepo = ctx.github?.issuesRepo;
  if (!issuesRepo) return "hash";
  if (!ctx.codeRepo) return "words";
  return issuesRepoDiffers({ codeRepo: ctx.codeRepo, issuesRepo }) ? "words" : "hash";
}

/** One part of a parenthesized list that cites, per form: exactly `#N` or `issue N`. */
const CITE_PART = Object.freeze({ hash: /^#(\d+)$/, words: /^issue (\d+)$/ });

/** The one cite reader (#234): the issue numbers `text` cites in `form`, each once, in order. A
 * citation is a parenthesized list split at commas (`, ` or `,`): `(#N)`, `(#N, slice K)`,
 * `(#A, #B)`; in the `words` form `(issue N)`, `(issue N, slice K)`, `(issue A, issue B)`. A part
 * counts only when it is exactly `#N` (or `issue N`): `(PR #9)`, `( #7)` and `(see #5)` cite
 * nothing, and the other parts of a list (`slice K`) are skipped. `#23` never reads as `#234`.
 * Every reader of a cite and every writer that checks one calls this; there is no second pattern.
 * @param {string} text @param {IssueRefForm} form @returns {string[]} */
export function issueRefsIn(text, form) {
  /** @type {string[]} */ const out = [];
  for (const group of text.matchAll(/\(([^()\n]*)\)/g))
    for (const part of (group[1] ?? "").split(/, ?/)) {
      const n = CITE_PART[form].exec(part)?.[1];
      if (n && !out.includes(n)) out.push(n);
    }
  return out;
}

/** The issue keys `text` cites (#265), each once, in order: what `issueRefsIn` reads (the number),
 * plus a part that is exactly a repo key `x#N` (ui/lib/issue-ref.js, read as `x#N`, the repo
 * lower-cased). Only a keyed issue's readers call it, so a one-repo project reads as before.
 * @param {string} text @param {IssueRefForm} form @returns {string[]} */
export function issueKeysIn(text, form) {
  /** @type {string[]} */ const out = [];
  for (const group of text.matchAll(/\(([^()\n]*)\)/g))
    for (const part of (group[1] ?? "").split(/, ?/)) {
      const n = CITE_PART[form].exec(part)?.[1];
      const ref = n ? null : parseIssueRef(part);
      const key = n ?? (ref?.repo ? ref.key : undefined);
      if (key && !out.includes(key)) out.push(key);
    }
  return out;
}

/** Whether `text` cites issue `num` in `form` (issueRefsIn); a repo key `x#N` is cited `(x#N)`
 * (issueKeysIn). @param {string} text @param {string | number} num @param {IssueRefForm} form
 * @returns {boolean} */
export const citesIssue = (text, num, form) => {
  const ref = parseIssueRef(num);
  if (ref?.repo) return issueKeysIn(text, form).includes(ref.key);
  return issueRefsIn(text, form).includes(String(Number(num)));
};

/** The reference for issue `n` in `form`: `(#56)` or `(issue 56)`; a repo key `x#56` (#265) is
 * `(x#56)` in either form. @param {number | string} n @param {IssueRefForm} form @returns {string} */
export const renderIssueRef = (n, form) => {
  const ref = parseIssueRef(n);
  if (ref?.repo) return `(${ref.key})`;
  const num = ref ? ref.number : Number(n);
  return form === "words" ? `(issue ${num})` : `(#${num})`;
};

/** The issues repo a commit gate in `cwd` names to `gh` with -R ("" = the code repo, no -R) and the
 * reference of issue `n` in the project's form (#138, #140). No `issuesRepo` in the `github` block
 * (checked first, without git): `(#N)`, no -R. With one, the form is `issueRefForm` with the code
 * repo from `remoteRepo` (the checkout's origin); a `hash` form needs no -R either. THROWS, naming
 * the file, when the settings or their `github` block are broken: the gate asks then.
 * `repos`: the project's count of code repos (a workspace's children, else 1). `codeRepo` (#198):
 * with 2+, the code repo of `cwd` in issuekit's order (`childRepo`: the child's own `.issuekit.json`,
 * the manifest remote, the checkout's origin), "" when `cwd` is in no child; with 1, "" (unused).
 * A repo key `x#N` (#265): the issue lives in repo x's own list (its home, `homeOfKey`), named
 * with -R, and is cited `(x#N)`; a repo the workspace does not list, or with no GitHub remote, THROWS.
 * @param {string} cwd an absolute path @param {number | string} n the number, or a repo key
 * @param {(dir: string) => string | null} remoteRepo
 * @returns {{ issuesRepo: string, ref: string, codeRepo: string, repos: number }} */
export function gateIssueRef(cwd, n, remoteRepo) {
  // The settings lookup runs once (it may ask git for a linked worktree's main checkout).
  const found = resolveProjectDir(cwd);
  /** @type {GithubContextDeps} */
  const deps = { config: () => null, projectDir: () => found };
  const repos = findWorkspace(realPathOr(cwd, (p) => path.resolve(p)))?.repos.length ?? 1;
  const code = repos > 1 ? resolveGithubContext(cwd, { ...deps, config: ownConfig, remoteRepo }) : null; // prettier-ignore
  const scope = { codeRepo: code?.codeRepo ?? "", repos };
  const keyed = parseIssueRef(n);
  if (keyed?.repo) {
    const home = homeOfKey(keyed.key, cwd);
    if (!home) throw new Error(`issue ${keyed.key}: repo "${keyed.repo}" is not a GitHub repo of this workspace`); // prettier-ignore
    return { issuesRepo: home, ref: renderIssueRef(keyed.key, "hash"), ...scope };
  }
  const issuesRepo = resolveGithubContext(cwd, deps).github?.issuesRepo;
  if (!issuesRepo) return { issuesRepo: "", ref: renderIssueRef(n, "hash"), ...scope };
  const form = issueRefForm(resolveGithubContext(cwd, { ...deps, remoteRepo }));
  return { issuesRepo: form === "hash" ? "" : issuesRepo, ref: renderIssueRef(n, form), ...scope };
}

/** The `.issuekit.json` of the folder `dir` itself (a workspace child's own file; `childRepo` takes
 * no other), or null. THROWS, naming the file, when it is not a JSON object.
 * @param {string} dir @returns {FoundConfig | null} */
function ownConfig(dir) {
  const file = path.join(dir, ".issuekit.json");
  if (!existsSync(file)) return null;
  /** @type {unknown} */
  let cfg;
  try {
    cfg = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file} is not valid JSON`, { cause: e });
  }
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg))
    throw new Error(`${file} must contain a JSON object`);
  return { dir, cfg: /** @type {{ repo?: string }} */ (cfg) };
}
