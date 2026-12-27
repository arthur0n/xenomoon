#!/usr/bin/env node
// The one shell reader (ui/lib/shell-read.js, #138) as a one-line CLI for the shell hooks. Reads
// the command on stdin and prints ONE line of JSON, from ONE type-checked function
// (`readHookFacts` in ui/lib/consequential.read.js); this file holds no matcher of its own:
//   {"commit":true|false,"gitMutate":true|false}
// `commit`: a segment the shell runs is `git [global options] commit`, after the run words
// (`rtk`, `env`, `VAR=x`, `timeout 5` …) are dropped. `gitMutate`: a segment mutates the repo
// (`gitMutates`, shared with ui-control.js) or pushes. The reader's segments include the strings
// of `sh|bash|zsh|dash -c` and `eval`, unquoted `$(…)` and backticks, heredocs fed to a shell,
// and the substitutions that still run inside double quotes. Quoted text is a word, never a
// command: `echo "git commit"` and `issuekit commit 5 -m "git commit"` are not commits.
// The reader cannot be loaded, or throws → nothing on stdout, a message on stderr, exit 1.
//
// `shell-read.mjs --issue-ref <folder> <N|x#N>`: the commit gate's issue context (#140), from ONE
// type-checked function (`gateIssueRef` in ui/lib/github-context.js), the checkout's origin read
// with git here: {"issuesRepo":"owner/name"|"","ref":"(#N)"|"(issue N)"|"(x#N)","codeRepo":"owner/name"|"",
// "repos":<count of code repos>} (#198: codeRepo is set only with 2+ repos). Settings that cannot be
// read → the reason on stdout and stderr, exit 1 (the gate asks).
//
// `shell-read.mjs --destroy`: the destructive guards' facts (#264), from ONE type-checked function
// (`readDestroyFacts` in ui/lib/consequential.destroy.js): {"git":…,"del":…,"device":…,"text":…}.
// Cannot run → nothing on stdout, exit 1 (the guard asks; only a missing node keeps raw patterns).
// `shell-read.mjs --command`: the command of the PreToolUse payload on stdin, as text, for a guard
// on a machine without jq. A payload that is not JSON → nothing on stdout, exit 1.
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

/** The `--issue-ref` mode. @param {string} root @param {string} dir @param {number | string} n */
async function issueRef(root, dir, n) {
  const lib = (/** @type {string} */ f) => import(path.join(root, "ui", "lib", f));
  const { gateIssueRef } = await lib("github-context.js");
  const { githubSlug } = await lib("workspace.js");
  const r = gateIssueRef(path.resolve(dir), n, (/** @type {string} */ d) => originRepo(githubSlug, d)); // prettier-ignore
  const out = { issuesRepo: r.issuesRepo, ref: r.ref, codeRepo: r.codeRepo, repos: r.repos };
  process.stdout.write(`${JSON.stringify(out)}\n`);
}

/** The issue of `arg`: digits as before (a number), or a repo key `x#12` (ui/lib/issue-ref.js,
 * #265) as its key, read at its home and cited `(x#12)` (gateIssueRef); refused while repo-prefixed
 * issues are off (MULTI_REPO_KEYS); NaN for anything else.
 * @param {string} root @param {string} arg @returns {Promise<number | string>} */
async function issueNumberOf(root, arg) {
  if (/^[0-9]+$/.test(arg)) return Number(arg);
  const { parseIssueRef, MULTI_REPO_KEYS } = await import(path.join(root, "ui", "lib", "issue-ref.js")); // prettier-ignore
  const ref = parseIssueRef(arg);
  if (!ref?.repo) return NaN;
  if (!MULTI_REPO_KEYS)
    throw new Error(`issue "${ref.key}" names a repo, and repo-prefixed issues are not on yet`);
  return ref.key;
}

/** The `--destroy` mode. @param {string} root */
async function destroyFacts(root) {
  const mod = await import(path.join(root, "ui", "lib", "consequential.destroy.js"));
  if (typeof mod.readDestroyFacts !== "function") throw new Error("readDestroyFacts missing");
  const f = mod.readDestroyFacts(await readStdin());
  const out = { git: f.git === true, del: f.del === true, device: f.device === true, text: f.text === true }; // prettier-ignore
  process.stdout.write(`${JSON.stringify(out)}\n`);
}

/** The `--command` mode: `.tool_input.command` of the payload, "" when it has none. */
async function payloadCommand() {
  const p = JSON.parse(await readStdin());
  const c = p && typeof p === "object" ? p.tool_input?.command : undefined;
  process.stdout.write(typeof c === "string" ? c : "");
}

if (process.argv[2] === "--destroy" || process.argv[2] === "--command") {
  try {
    if (process.argv[2] === "--command") await payloadCommand();
    else await destroyFacts(await frameworkRoot());
  } catch (e) {
    process.stderr.write(`shell-read.mjs: ${process.argv[2]} could not run: ${String(e)}\n`);
    process.exitCode = 1;
  }
} else if (process.argv[2] === "--issue-ref") {
  try {
    const root = await frameworkRoot();
    const n = await issueNumberOf(root, process.argv[4] ?? "");
    if (typeof n === "number" && Number.isNaN(n))
      throw new Error("--issue-ref needs a folder and an issue number");
    await issueRef(root, process.argv[3] || process.cwd(), n);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    process.stdout.write(why);
    process.stderr.write(`shell-read.mjs: ${why}\n`);
    process.exitCode = 1;
  }
} else
  try {
    const mod = await import(
      path.join(await frameworkRoot(), "ui", "lib", "consequential.read.js")
    );
    if (typeof mod.readHookFacts !== "function") throw new Error("readHookFacts missing");
    const { commit, gitMutate } = mod.readHookFacts(await readStdin());
    const out = { commit: commit === true, gitMutate: gitMutate === true };
    process.stdout.write(`${JSON.stringify(out)}\n`);
  } catch (e) {
    process.stderr.write(`shell-read.mjs: the shell reader could not run: ${String(e)}\n`);
    process.exitCode = 1;
  }
