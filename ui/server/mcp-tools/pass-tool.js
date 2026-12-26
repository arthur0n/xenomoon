// The owner pass (#173): when a step of the flow is refused by the framework's guards and no tool
// or verb of the flow can do it, the orchestrator asks the owner, on one card, to run that exact
// command once outside the flow's tools. Main session only: canUseTool refuses a sub-agent
// (session-permissions.js `passDecision`) and hands the handler its caller under the call's
// tool_use id; a background agent never reaches canUseTool, so its call has no label here and is
// refused too. The card is the session's one owner round trip (`waitFor("permission", …)`).
// It needs no issue (#239): the project issue is optional, and an older framework issue found by
// the agent's search words is shown on the card (pass-tool.search.js). With none found, the card
// also offers "Run once and file an issue" (pass-tool.report.js): one click runs the command, then
// files exactly the issue shown, as the framework repo owner.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { frameworkRepo } from "../../lib/framework-remote.js";
import { ONCE_BUTTONS, passIssue } from "../../lib/permission-buttons.js";
import { FRAMEWORK_DIR, PROJECT_DIR } from "../core/config.js";
import { frameworkOwnerEnv, runGh } from "../core/gh-token.js";
import { run as runChild } from "../cli/issuekit-lib.js";
import { strictProjectTerms } from "../cli/known-projects.js";
import { PASS_SUB_REFUSED, PASS_TOOL } from "../core/session-permissions.js";
import { pauseRefusal, readPause } from "../features/tasks/pause.js";
import { writeBlocked } from "../features/tasks/tasks-store.blocked.js";
import { readTasks } from "../features/tasks/tasks-store.js";
import { issueLabel } from "../../lib/issue-ref.js";
import { resolveToolIssue } from "./issue-ctx.js";
import { cwdRefusal, destructiveDeny, guardsBroken, realFolder, runOnce } from "./pass-tool.run.js";
import { reportRefusal, searchWordsRefusal } from "./pass-tool.search.js";
import { fileAfterRun, prepareFile, reportShapeRefusal } from "./pass-tool.report.js";

/** The card's title. */
export const PASS_TITLE = "Run once, outside the flow's tools";

/** @typedef {import("../../lib/types.js").Reply} Reply */
/** @typedef {import("./pass-tool.search.js").PassReport} PassReport */
/** @typedef {{ issue?: number | string, command: string, cwd: string, refusal: string, searchWords: string, report: PassReport }} PassInput */
/** @typedef {import("./pass-tool.run.js").RunResult} RunResult */
/**
 * @typedef {{
 *   waitFor: import("../../lib/types.js").WaitFor,
 *   callers: import("../core/session-permissions.js").CallerQueue,
 *   send: (obj: import("../../lib/types.js").OutMsg) => void,
 *   log: (dir: string, obj: import("../../lib/types.js").OutMsg) => void,
 *   projectDir?: string,
 *   frameworkRepo?: () => string | null,
 *   gh?: import("./pass-tool.search.js").PassGh,
 *   readPause?: typeof readPause,
 *   readTasks?: typeof readTasks,
 *   writeBlocked?: typeof writeBlocked,
 *   destructiveDeny?: typeof destructiveDeny,
 *   guardsBroken?: () => string | null,
 *   run?: (command: string, cwd: string) => Promise<RunResult>,
 *   projectTerms?: () => import("../cli/known-projects.js").StrictTerms,
 *   ownerEnv?: import("./pass-tool.report.js").OwnerEnv,
 *   fileRun?: import("./pass-tool.report.js").FileRun,
 * }} PassDeps
 */

/** @param {string} text */
const answer = (text) => ({ content: [{ type: /** @type {const} */ ("text"), text }] });

/** The first refusal before any card, else null. @param {PassInput} input
 * @param {string} caller @param {Required<PassDeps>} d @returns {string | null} */
function refusalOf(input, caller, d) {
  if (caller !== "main") return PASS_SUB_REFUSED;
  const pause = d.readPause(d.projectDir);
  if (pause) return pauseRefusal("the pass tool", pause.since);
  const asked =
    searchWordsRefusal(input.searchWords) ??
    reportRefusal(input.report) ??
    reportShapeRefusal(input.report);
  if (asked) return asked;
  const where = cwdRefusal(input.cwd, d.projectDir);
  if (where) return where;
  const broken = d.guardsBroken();
  if (broken) return broken;
  const deny = d.destructiveDeny(input.command);
  if (deny)
    return `This command is one the destructive guards refuse, and a pass never runs it. Nothing was run.\n\n${deny}`; // prettier-ignore
  return null;
}

/** The answer after a run; `filed` is the filing's line, said also after a failed run.
 * @param {PassInput} req @param {RunResult} r @param {Required<PassDeps>} d @param {string} filed */
function runAnswer(req, r, d, filed) {
  const head = r.timedOut
    ? `The command ran past the time limit and was stopped (${Math.round(r.ms / 1000)} s).`
    : `Exit code ${r.code} after ${r.ms} ms.`;
  const out = r.output ? `\n\nOutput:\n${r.output}` : "\n\n(no output)";
  if (r.code !== 0) return `${head}${out}\n\n${filed || "Nothing else was done."}`;
  const n = passIssue(req.issue);
  if (n) {
    const cleared = d.writeBlocked(n, null);
    if ("list" in cleared) d.send({ type: "tasks", tasks: cleared.list });
  }
  return (
    `${head}${out}\n\nRan once on the owner's approval. Call the flow's own tool${n ? ` for ${issueLabel(n)}` : ""} ` + // prettier-ignore
    "again (for example publish): it checks what is true now. This pass wrote no QA, review or " +
    "publish receipt." +
    (filed ? `\n\n${filed}` : "")
  );
}

/** The owner's typed words on the card, or "". @param {Reply} reply */
const wordsOf = (reply) => {
  const w = reply?.values?.words;
  return typeof w === "string" ? w.trim() : "";
};

/** The refusal when folder `asked` no longer resolves to `real` (the real path the card showed) or
 * is no longer a folder of the project, else null. @param {string} asked @param {string} real
 * @param {string} projectDir @returns {string | null} */
function folderChanged(asked, real, projectDir) {
  if (realFolder(asked) === real && !cwdRefusal(real, projectDir)) return null;
  return `The folder changed since the card opened: ${asked} is no longer ${real} in this project. Nothing was run.`; // prettier-ignore
}

/** The pass's project issue read against the board (#265): its key (passIssue), 0 for none, or the
 * refusal when the resolver refuses it. @param {unknown} raw @param {Required<PassDeps>} d
 * @returns {number | string | { refusal: string }} */
function passIssueOf(raw, d) {
  const asked = passIssue(raw);
  if (!asked) return 0;
  const found = resolveToolIssue(asked, d.readTasks());
  return found.ok ? passIssue(found.key) : { refusal: `pass refused: ${found.error}` };
}

/** One pass call, after its caller is known. Exported for the tests.
 * @param {PassInput} input @param {string} caller @param {Required<PassDeps>} d */
export async function pass(input, caller, d) {
  const refused = refusalOf(input, caller, d);
  if (refused) return answer(refused);
  // The request is stored when the card opens and taken by the first answer: one yes, one run.
  // Its folder is the real path, shown on the card and checked again before the run.
  /** @type {PassInput | null} */
  let stored = { ...input, cwd: realFolder(input.cwd) || input.cwd };
  /** @type {PassInput | null} */
  let taken = null;
  const n = passIssueOf(input.issue, d);
  if (typeof n === "object") return answer(n.refusal);
  stored = { ...stored, ...(n ? { issue: n } : {}) };
  const prep = prepareFile(input, d);
  if ("refusal" in prep) return answer(prep.refusal);
  const { command, cwd, refusal } = stored;
  const card = {
    toolName: PASS_TOOL,
    input: { title: PASS_TITLE, command, cwd, refusal, ...(n ? { issue: n } : {}), ...prep.shown }, // prettier-ignore
    agent: caller,
    buttons: ONCE_BUTTONS,
  };
  d.log("auto", { type: "pass", phase: "request", ...stored });
  const reply = await d.waitFor("permission", card, () => {
    if (!stored) return { applied: false, reason: "this pass was answered already" };
    taken = stored;
    stored = null;
    return { applied: true };
  });
  const req = /** @type {PassInput | null} */ (taken);
  const words = wordsOf(reply);
  if (!req || !reply?.allow || words) {
    d.log("auto", { type: "pass", phase: "outcome", approved: false, words });
    return answer(
      words
        ? `The owner said no, in these words: ${words}\n\nNothing was run.`
        : "The owner said no. Nothing was run.",
    );
  }
  const moved = folderChanged(input.cwd, req.cwd, d.projectDir);
  if (moved) {
    d.log("auto", { type: "pass", phase: "outcome", approved: false, moved: true });
    return answer(moved);
  }
  const r = await d.run(req.command, req.cwd);
  // "Run once and file an issue": filed after the run, whatever its exit; a failed filing never
  // runs the command again.
  const filed = fileAfterRun(reply, prep, d.fileRun);
  d.log("auto", { type: "pass", phase: "outcome", approved: "owner", exit: r.code, ms: r.ms, timedOut: r.timedOut, ...(filed ? { filed: filed.startsWith("Filed ") } : {}) }); // prettier-ignore
  return answer(runAnswer(req, r, d, filed));
}

/** The real dependencies, with `deps` over them. @param {PassDeps} deps @returns {Required<PassDeps>} */
function withDefaults(deps) {
  return {
    projectDir: PROJECT_DIR,
    frameworkRepo: () => frameworkRepo(FRAMEWORK_DIR),
    gh: runGh,
    readPause,
    readTasks,
    writeBlocked,
    destructiveDeny,
    guardsBroken: () => guardsBroken(),
    run: (command, cwd) => runOnce(command, cwd),
    projectTerms: () =>
      strictProjectTerms({ installs: [FRAMEWORK_DIR], boundProjectDir: deps.projectDir ?? PROJECT_DIR }), // prettier-ignore
    ownerEnv: (repo) => frameworkOwnerEnv(repo),
    fileRun: (cmd, args, opts) => runChild(cmd, args, opts),
    ...deps,
  };
}

/** Build the pass tool (registered by ui-server.js). @param {PassDeps} deps */
export function makePassTool(deps) {
  const d = withDefaults(deps);
  return tool(
    "pass",
    "Owner pass: ask the owner, on one card, to run ONE exact shell command once, outside the " +
      "flow's tools. Only for a step the framework's guards refused when no tool or verb of the " +
      "flow can do it. A refusal that names the tool or agent to use is followed, not passed. " +
      "No issue is needed: call it in the same turn as the refusal, with 2 to 4 search words for " +
      "the gap and the report you would file, all in this one call. Never ask in chat and " +
      "never try another spelling of the refused command. Orchestrator only.",
    {
      issue: z.union([z.number().int(), z.string()]).optional().describe("Optional: the project issue the refused step belongs to; a run that exits 0 clears its blocked mark."), // prettier-ignore
      command: z.string().describe("The exact shell command, one string, as it was refused."),
      cwd: z.string().describe("The absolute folder to run it in (a folder of this project)."),
      refusal: z.string().describe("The refusal text the step got, pasted."),
      searchWords: z.string().describe("2 to 4 words naming the gap, to look for an older framework issue by its title."), // prettier-ignore
      report: z
        .object({
          title: z.string().describe("The framework issue's title."),
          whatHappened: z.string().describe("What was refused and why no tool does it."),
          expected: z.string().describe("What should have happened."),
        })
        .describe("The framework issue you would file for this gap."),
    },
    async (input, extra) => pass(input, d.callers.take(PASS_TOOL, extra), d),
    { alwaysLoad: true },
  );
}
