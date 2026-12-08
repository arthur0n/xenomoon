#!/usr/bin/env node
// PreToolUse(Bash) — the git identity gate (#140): in a project whose settings carry a `github` block, a
// `git commit` must record the project's email and a `git push` must be allowed and go to an HTTPS GitHub
// address, judged with the git config of the folder each runs in (ui/lib/git-identity*.js). No block: silent.
// Fail-closed once a block is seen (deny naming the cause); a block it cannot even look for asks.
import { Buffer } from "node:buffer";
import path from "node:path";
import process from "node:process";

/** A command that runs neither git nor gh once quotes and backslashes are gone: no settings read,
 * no git run. Any git word counts (an alias such as `git x` may commit or push). @param {string} cmd */
const noGitAct = (cmd) => !/\b(git|gh)\b/.test(cmd.replace(/['"\\]/g, ""));

/** The hook's decision on stdout, in the shape every PreToolUse hook here emits.
 * @param {"ask" | "deny"} decision @param {string} reason */
function emit(decision, reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: decision,
        permissionDecisionReason: reason,
      },
    }),
  );
  process.exit(0);
}
const PREFIX = "The git identity gate";

/** @returns {Promise<string>} */
async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

/** The framework's ui/lib module `name`, through the installer's recorded root.
 * @param {string} name @returns {Promise<any>} */
async function lib(name) {
  const { FRAMEWORK_DIR } = /** @type {{ FRAMEWORK_DIR: string }} */ (
    await import("./project-policy.mjs")
  );
  return import(path.join(FRAMEWORK_DIR, "ui", "lib", name));
}

/** The one `github` block of the folders the command acts in, or null when none has one. THROWS on
 * a broken block, and when two folders carry different blocks.
 * @param {typeof import("../../ui/lib/github-context.js")} ctx @param {string[]} dirs */
function blockOf(ctx, dirs) {
  /** @type {import("../../ui/lib/project-settings.js").GithubSettings | null} */
  let found = null;
  for (const d of dirs) {
    const { github } = ctx.resolveGithubContext(d, { config: () => null });
    if (github && found && JSON.stringify(github) !== JSON.stringify(found))
      throw new Error(
        "the command commits or pushes in folders whose projects have different GitHub settings; run each project's commit or push in its own command",
      );
    found ??= github;
  }
  return found;
}

/** Judge one command run from `cwd`. @param {string} cmd @param {string} cwd */
async function judge(cmd, cwd) {
  /** @type {typeof import("../../ui/lib/github-context.js")} */
  let ctx;
  /** @type {typeof import("../../ui/lib/git-identity.js")} */
  let id;
  try {
    ctx = await lib("github-context.js");
    id = await lib("git-identity.js");
  } catch {
    emit("ask", `${PREFIX} could not load ui/lib/github-context.js or ui/lib/git-identity.js, so it cannot tell whether this project limits commits and pushes. Reinstall the framework, or approve only if this commit or push is the project's.`); // prettier-ignore
    return;
  }
  const dirs = [...new Set([cwd, ...id.gitFolders(cmd).map((d) => path.resolve(cwd, d))])];
  let github;
  try {
    github = blockOf(ctx, dirs);
  } catch (e) {
    emit("deny", `${PREFIX} cannot read this project's GitHub settings: ${e instanceof Error ? e.message : String(e)}. Fix the settings, then run the command again.`); // prettier-ignore
    return;
  }
  const stale = id.staleIdentityWhy({ command: cmd, github, marker: process.env.XENOMOON_GH_IDENTITY }); // prettier-ignore
  if (stale) emit("deny", `${PREFIX}: ${stale}`);
  if (!github) return;
  try {
    /** @type {typeof import("../../ui/lib/git-identity.facts.js")} */
    const facts = await lib("git-identity.facts.js");
    /** @type {Map<string, ReturnType<typeof facts.readGitFacts>>} */
    const seen = new Map();
    /** @param {string} d */
    const factsAt = (d) => {
      const abs = path.resolve(cwd, d);
      if (!seen.has(abs)) seen.set(abs, facts.readGitFacts(abs));
      return /** @type {ReturnType<typeof facts.readGitFacts>} */ (seen.get(abs));
    };
    const env = process.env;
    for (const r of [
      id.checkCommitIdentity({ command: cmd, env, factsAt, github }),
      id.checkPushIdentity({ command: cmd, factsAt, github }),
    ])
      if (r.decision === "deny") emit("deny", r.reason);
  } catch (e) {
    emit("deny", `${PREFIX} failed on a project with GitHub settings (${e instanceof Error ? e.message : String(e)}), so this commit or push is refused. Reinstall the framework, or ask the owner.`); // prettier-ignore
  }
}

try {
  const payload = /** @type {{ tool_input?: { command?: unknown }, cwd?: unknown }} */ (
    JSON.parse(await readStdin())
  );
  const cmd = payload.tool_input?.command;
  if (typeof cmd === "string" && !noGitAct(cmd)) {
    const cwd =
      typeof payload.cwd === "string" && path.isAbsolute(payload.cwd) && !payload.cwd.includes("\0")
        ? payload.cwd
        : process.cwd();
    await judge(cmd, cwd);
  }
} catch {
  emit("ask", `${PREFIX} could not read this tool call, so it cannot tell whether a commit or push in it is the project's. Approve only if it is.`); // prettier-ignore
}
process.exit(0);
