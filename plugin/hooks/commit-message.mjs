#!/usr/bin/env node
// The commit-message reader (ui/lib/commit-message.js, #5) as a one-line CLI for the shell hooks,
// so commit-parse.sh answers "how many commits", "which issue" and "which -C folder" with the
// quote-aware reader instead of sed. Reads the command on stdin and prints ONE line of JSON:
//   {"state":…,"commits":N,"dirs":["…"],"dir":"…"|null,"dirWhy":null|"…","issuesRepo":"…",
//    "ref":"…","issue":N?,"why":"…"?}
// `dirs` are the decoded `-C` values of the commit's own git invocation, so a `-C` inside the message
// is never one; `dir` is the folder the commit runs in after its `cd`s and -C ("" = here), null when a
// move cannot be read (`dirWhy` says why). `issuesRepo` is the repo `gh` must target with -R ("" = the
// code repo, no -R); `ref` is the issue's reference in the project's form, `(#56)` or `(issue 56)`
// (with `N` for the number when no issue is known; argv[3] = an issue number handed over directly).
// JSON.stringify never emits a raw newline.
// Any failure (the reader cannot be imported, lacks readCommit, or throws) prints NOTHING and exits
// non-zero; commit-parse.sh turns that into "unreadable", never into "no issue".
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** The framework root: the installer's recorded one (project-policy.mjs), or the in-place layout
 * (`<plugin>/hooks/../..`) when that helper cannot be loaded — the same order as
 * consequential-gate.mjs. @returns {Promise<string>} */
async function frameworkRoot() {
  try {
    const h = await import("./project-policy.mjs");
    if (typeof h.FRAMEWORK_DIR === "string" && h.FRAMEWORK_DIR) return h.FRAMEWORK_DIR;
  } catch {
    /* fall through to the in-place layout */
  }
  return path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
}

/** @returns {Promise<string>} */
async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

/** @typedef {import("../../ui/lib/github-context.js").IssueRefForm} IssueRefForm */
/** @typedef {{ r: import("../../ui/lib/commit-message.js").CommitRead, form: IssueRefForm,
 * issuesRepo: string }} Reading */

/** The one output line for a reading. `ref` is rendered by github-context.js renderIssueRef: for
 * `given` (issuekit commit's issue), else the reading's issue, else with `N` for the number.
 * @param {Reading} x @param {(n: number, form: IssueRefForm) => string} render @param {number | null} given */
function line(x, render, given) {
  const { r, form, issuesRepo } = x;
  const n = given ?? (r.state === "issue" ? r.issue : null);
  const ref = n === null ? render(0, form).replace("0", "N") : render(n, form);
  const base = { state: r.state, commits: r.commits, dirs: r.dirs, dir: r.dir, dirWhy: r.dirWhy };
  const head = { ...base, issuesRepo, ref };
  if (r.state === "issue") return JSON.stringify({ ...head, issue: r.issue });
  if (r.state === "unreadable") return JSON.stringify({ ...head, why: r.why });
  return JSON.stringify(head);
}

/** `owner/name` of the checkout at `dir` from `git remote get-url origin`, run without a shell;
 * null on any failure, never a throw. @param {(r: string) => string | null} slug @param {string} dir */
function originRepo(slug, dir) {
  try {
    const out = execFileSync("git", ["-C", dir, "remote", "get-url", "origin"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    });
    return slug(out);
  } catch {
    return null;
  }
}

/** The reading in the issue form of the folder the commit runs in (github-context.js
 * issueRefForm), with the issues repo `gh` targets. Not a commit: nothing is resolved. No
 * `issuesRepo` (checked first without git): today's reading, `hash`, no -R. An already unreadable
 * reading keeps its own reason and only takes the form for its message. A broken settings file or
 * `github` block: unreadable, naming the file; never a fallback to `hash`.
 * @param {string} root @param {string} command @param {string} base the folder the hook runs in
 * @returns {Promise<Reading>} */
async function readInForm(root, command, base) {
  const lib = (/** @type {string} */ f) => import(path.join(root, "ui", "lib", f));
  const mod = await lib("commit-message.js");
  if (typeof mod.readCommit !== "function") throw new Error("readCommit missing");
  /** @type {import("../../ui/lib/commit-message.js").CommitRead} */
  const first = mod.readCommit(command);
  /** @type {Reading} */
  const today = { r: first, form: "hash", issuesRepo: "" };
  if (!first.commits) return today;
  const gc = await lib("github-context.js");
  const { githubSlug } = await lib("workspace.js");
  const { resolveProjectDir } = await lib("project-settings.js");
  const at = path.resolve(base, first.dir ?? "");
  // The settings lookup runs once (it may ask git for a linked worktree's main checkout).
  const found = resolveProjectDir(at);
  const deps = { config: () => null, projectDir: () => found };
  try {
    const issuesRepo = gc.resolveGithubContext(at, deps).github?.issuesRepo;
    if (!issuesRepo) return today;
    const remoteRepo = (/** @type {string} */ d) => originRepo(githubSlug, d);
    /** @type {IssueRefForm} */
    const form = gc.issueRefForm(gc.resolveGithubContext(at, { ...deps, remoteRepo }));
    if (form === "hash") return today;
    const r = first.state === "unreadable" ? first : mod.readCommit(command, { form, issuesRepo });
    return { r, form, issuesRepo };
  } catch (e) {
    if (first.state === "unreadable") return today;
    const why = e instanceof Error ? e.message : String(e);
    const { commits, dirs, dir, dirWhy } = first;
    return { ...today, r: { commits, dirs, dir, dirWhy, state: "unreadable", why } };
  }
}

try {
  // The folder the command starts in: argv[2] when the caller passes the payload cwd, else here.
  const base = process.argv[2] || process.cwd();
  const given = /^[0-9]+$/.test(process.argv[3] ?? "") ? Number(process.argv[3]) : null;
  const root = await frameworkRoot();
  const x = await readInForm(root, await readStdin(), base);
  const { renderIssueRef } = await import(path.join(root, "ui", "lib", "github-context.js"));
  process.stdout.write(`${line(x, renderIssueRef, given)}\n`);
} catch {
  process.exitCode = 1;
}
