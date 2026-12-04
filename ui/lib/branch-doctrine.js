// The project's way of working, read for GATING by the permission layer and the PreToolUse hook.
// It reads only through ways-of-working.js (the `waysOfWorking` block, #124) and only RELAXES:
// a push to a branch that is not main, a branch created under a pull-request way. A missing or
// invalid block gives null, and null gates every push and every branch creation. Node builtins +
// ui/lib pure modules only: the hook imports this file, so never `ui/server/core/config.js`.
import { readWaysOfWorking, landsOnMain } from "./ways-of-working.js";

/**
 * The project's way of working as the gates need it, or null when no line can be drawn (no block,
 * an invalid block, empty projectDir); null gates every push. `dev` is the branch pull requests
 * go into: `develop` under `pr-into-develop`, main otherwise.
 * @param {string} projectDir
 * @returns {{ model: import("./ways-of-working.js").Way, prod: string, dev: string } | null} */
export function readBranchModel(projectDir) {
  const ways = readWaysOfWorking(projectDir);
  if (!ways) return null;
  return { model: ways.way, prod: ways.main, dev: ways.develop ?? ways.main };
}

/**
 * Does the way of working SANCTION creating branches? Under `pr-into-main` and `pr-into-develop`
 * each change goes on its own branch, so creating one follows the owner's setup answer and never
 * asks. `push-to-main` keeps no branches, so a creation there is a deviation worth its prompt; no
 * recorded way gives nothing to check against, so it gates too.
 * @param {ReturnType<typeof readBranchModel>} doctrine
 * @returns {boolean} */
export function branchCreationRoutine(doctrine) {
  return !!doctrine && (doctrine.model === "pr-into-main" || doctrine.model === "pr-into-develop");
}

/**
 * Does this push land on main? Three answers:
 *   false — the command is the ROUTINE shape (`git push <remote> <branch>`, see
 *           `routinePushTarget`) and its branch is not main: the pipeline's daily publish.
 *   true  — the routine shape targeting main.
 *   null  — no line can be drawn (no way recorded, or not the routine shape): gates like true.
 * @param {string | null} target `routinePushTarget(cmd)`
 * @param {ReturnType<typeof readBranchModel>} doctrine
 * @returns {boolean | null} */
export function deployReaching(target, doctrine) {
  if (!doctrine) return null;
  return landsOnMain(target, { way: doctrine.model, main: doctrine.prod, goLive: "none" });
}
