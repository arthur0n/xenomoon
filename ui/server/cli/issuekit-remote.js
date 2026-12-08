// issuekit — the one gate on writes to a remote (#140). With `github.noAgentPush` in the project's
// settings, no issuekit call pushes, opens/merges/edits a pull request or changes a remote ref: the
// runners here refuse such a call before it starts. A read passes untouched and reads no settings.
// issuekit-plumb and issuekit-push take their runners from here, never from issuekit-lib directly.
import { run as libRun, git as libGit, ghNode as libGhNode, ghNodes as libGhNodes } from "./issuekit-lib.js"; // prettier-ignore
import { resolveGithubContext } from "../../lib/github-context.js";
import { projectSettingsFile } from "../../lib/project-paths.js";
import { OWNER_PUSH } from "../../lib/git-identity.push.js";
import { gitWrite, isRemoteWrite } from "../../lib/remote-write.js";

/** The one classifier of remote writes lives in ui/lib/remote-write.js (the git identity hook
 * reads the same module). */
export { isRemoteWrite };

/** THE decision: the refusal when the project of `cwd` sets `github.noAgentPush`, else null.
 * Settings are found the way every #140 reader finds them (`resolveGithubContext`: a workspace
 * child reads the parent's); only the settings are needed, so no repo lookup runs. THROWS, naming
 * the file, when the settings or the block are broken. @param {string} [cwd] @param {string} [what]
 * @returns {string | null} */
export function ownerPushRefusal(cwd = process.cwd(), what = "this issuekit call") {
  const ctx = resolveGithubContext(cwd, { config: () => null });
  if (!ctx.github?.noAgentPush || !ctx.settingsDir) return null;
  return (
    `${what} writes to the remote and is refused: \`github.noAgentPush\` is true in ` +
    `${projectSettingsFile(ctx.settingsDir)}, so the owner pushes by hand. ${OWNER_PUSH}`
  );
}

/** Throw the refusal when the project forbids agent pushes. @param {string} what @param {string} [cwd] */
export function assertMayWriteRemote(what, cwd = process.cwd()) {
  const refusal = ownerPushRefusal(cwd, what);
  if (refusal) throw new Error(refusal);
}

/** @param {string} cmd @param {string[]} args */
const guard = (cmd, args) => {
  if (!isRemoteWrite(cmd, args)) return;
  const unread = cmd === "git" && gitWrite(args) === "unreadable";
  const call = unread ? `\`git ${args.join(" ")}\` (its git verb could not be read, so it counts as a write)` : `\`${cmd} ${args.slice(0, 2).join(" ")}\``; // prettier-ignore
  assertMayWriteRemote(call);
};

/** issuekit-lib `run`, refused first when it would write to a remote and the project forbids it.
 * @type {typeof libRun} */
export const run = (cmd, args, opts) => {
  guard(cmd, args);
  return libRun(cmd, args, opts);
};
/** @param {string[]} args @param {import("./issuekit-lib.js").RunOpts} [opts] */
export const gh = (args, opts) => run("gh", args, opts);
/** @type {typeof libGit} */
export const git = (args) => (guard("git", args), libGit(args));
/** @type {typeof libGhNode} */
export const ghNode = (args) => (guard("gh", args), libGhNode(args));
/** @type {typeof libGhNodes} */
export const ghNodes = (args) => (guard("gh", args), libGhNodes(args));
