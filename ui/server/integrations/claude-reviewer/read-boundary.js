// The Claude reviewer reads only the repo under review (#272, fold 2): a PreToolUse hook checks
// every Read, Grep and Glob call on the resolved real path (symlinks followed) and refuses a path
// outside the repo folder or a secret file. A hook, not canUseTool and not cwd: the SDK auto-allows
// an in-cwd Read without calling canUseTool (measured 2026-12-25 with the SDK 0.3.332), while a
// PreToolUse callback (sdk.d.ts:2062, output sdk.d.ts:3259) ran for it even under the fresh run's
// `disableAllHooks` managed setting.
import { realpathSync } from "node:fs";
import path from "node:path";
import { isSecretFile, secretGrepGlobs } from "./secret-files.js";

/** Grep's glob that keeps secret files out of a folder search, from the one policy. */
const SECRET_GLOBS = secretGrepGlobs();

/** The real path of `p`: of the path itself when it exists, else of its nearest existing folder
 * with the rest joined on, so a symlinked folder is still seen. @param {string} p @returns {string} */
function realOf(p) {
  try {
    return realpathSync(p);
  } catch {
    const parent = path.dirname(p);
    return parent === p ? p : path.join(realOf(parent), path.basename(p));
  }
}

/** Whether `p` (absolute, real) is the root or inside it. @param {string} root @param {string} p */
const inside = (root, p) => p === root || p.startsWith(root + path.sep);

/** A Glob pattern's fixed head (the folders before its first wildcard). @param {string} pattern */
function globHead(pattern) {
  const parts = pattern.split("/");
  const at = parts.findIndex((s) => /[*?[\]{}]/.test(s));
  return (at === -1 ? parts : parts.slice(0, at)).join("/") || ".";
}

/** The paths one call reads, relative ones against the root.
 * @param {string} tool @param {Record<string, unknown>} input @returns {string[]} */
function pathsOf(tool, input) {
  const str = (/** @type {unknown} */ v) => (typeof v === "string" && v ? v : ".");
  if (tool === "Read") return [str(input.file_path)];
  if (tool === "Grep") return [str(input.path)];
  const base = str(input.path);
  const head = globHead(typeof input.pattern === "string" ? input.pattern : "");
  return [base, path.isAbsolute(head) ? head : path.join(base, head)];
}

/** Why a Read, Grep or Glob call is refused, or null. @param {string} root the repo's real path
 * @param {string} tool @param {Record<string, unknown>} input @returns {string | null} */
export function readRefusal(root, tool, input) {
  if (
    tool === "Glob" &&
    typeof input.pattern === "string" &&
    input.pattern.split("/").includes("..")
  )
    return "a Glob pattern may not climb out with ..";
  for (const p of pathsOf(tool, input)) {
    const real = realOf(path.resolve(root, p));
    if (!inside(root, real)) return `${p} is outside the repo under review (${root})`;
    if (tool !== "Glob" && isSecretFile(real)) return `${p} is a secret file; secret files are never read`; // prettier-ignore
  }
  return null;
}

/** The Grep input with the secret files kept out of a folder search. @param {Record<string, unknown>} input */
function grepWithoutSecrets(input) {
  const glob = typeof input.glob === "string" && input.glob.trim() ? `${input.glob} ` : "";
  return { ...input, glob: `${glob}${SECRET_GLOBS}` };
}

/** The PreToolUse hooks of one review run in `root` (a folder): deny a refused call with its
 * reason; let a Grep run only with the secret files kept out. The matcher is the one place the
 * three tool names meet: a tool added to the fresh run outside it is not checked here.
 * @param {string} root @returns {NonNullable<import("@anthropic-ai/claude-agent-sdk").Options["hooks"]>} */
export function readBoundaryHooks(root) {
  const real = realOf(path.resolve(root));
  /** @type {import("@anthropic-ai/claude-agent-sdk").HookCallback} */
  const check = async (hookInput) => {
    if (hookInput.hook_event_name !== "PreToolUse") return { continue: true };
    const input = /** @type {Record<string, unknown>} */ (hookInput.tool_input ?? {});
    const why = readRefusal(real, hookInput.tool_name, input);
    if (why) return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: why } }; // prettier-ignore
    if (hookInput.tool_name !== "Grep") return { continue: true };
    return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", updatedInput: grepWithoutSecrets(input) } }; // prettier-ignore
  };
  // onFailure "block" (sdk.d.ts:1197): a hook that throws blocks the call instead of letting it run.
  return { PreToolUse: [{ matcher: "Read|Grep|Glob", hooks: [check], onFailure: "block" }] };
}
