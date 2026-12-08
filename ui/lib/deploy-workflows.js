// The workflows that deploy on push to a branch: one detection, shared by project setup
// (ui/server/cli/new.js proposes the way of working and go live from it) and the board's close
// check (ui/server/features/tasks/publish-check.js finds the deploy workflow when
// `.issuekit.json` names none, #138). Two copies would drift, so there is one.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** @typedef {{ name: string, text: string }} WorkflowFile */

/** The repo's workflow files in `.github/workflows`, as {name, text}; empty when it has none or
 * the folder cannot be read. @param {string} dir @returns {WorkflowFile[]} */
export function projectWorkflows(dir) {
  const wfDir = path.join(dir, ".github", "workflows");
  try {
    return readdirSync(wfDir)
      .filter((f) => /\.ya?ml$/.test(f))
      .map((name) => ({ name, text: readFileSync(path.join(wfDir, name), "utf8") }));
  } catch {
    return [];
  }
}

/** Workflow files that run on a push to `branch`.
 *
 * Deliberately conservative: it matches the `on: push:` trigger listing the branch, NOT the
 * word "deploy" anywhere in the file. A workflow that merely mentions deployment is not a
 * deployment, and a false warning here would train someone to ignore a true one. It matches on
 * the trigger only, so a lint workflow on push to the branch counts too: whoever uses the answer
 * names the workflow it trusted.
 * @param {WorkflowFile[]} workflows @param {string} branch
 * @returns {string[]} names, in the order given */
export function deploysOnPush(workflows, branch) {
  return workflows
    .filter(({ text }) => {
      const on = /(^|\n)on:\s*(\n[\s\S]*?)?(?=\n\S|$)/.exec(text)?.[0] ?? "";
      const push = /(^|\n)\s+push:\s*(\n[\s\S]*?)?(?=\n\s{0,2}\S|$)/.exec(on)?.[0] ?? "";
      if (!push) return false;
      const branches = /branches:\s*(\[[^\]]*\]|(?:\n\s+-\s*\S+)+)/.exec(push)?.[1] ?? "";
      // No `branches:` filter means every branch, which includes this one.
      if (!branches) return true;
      return new RegExp(`(^|[\\s\\[,'"-])${branch}([\\s\\],'"]|$)`).test(branches);
    })
    .map(({ name }) => name);
}
