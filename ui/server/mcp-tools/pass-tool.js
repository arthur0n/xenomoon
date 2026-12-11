// The owner pass (#173): when a step of the flow is refused by the framework's guards and no tool
// or verb of the flow can do it, the orchestrator asks the owner, on one card, to run that exact
// command once outside the flow's tools. Main session only: canUseTool refuses a sub-agent
// (session-permissions.js `passDecision`) and hands the handler its caller under the call's
// tool_use id; a background agent never reaches canUseTool, so its call has no label here and is
// refused too. The card is the session's one owner round trip (`waitFor("permission", …)`).
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { frameworkRepo } from "../../lib/framework-remote.js";
import { ONCE_BUTTONS } from "../../lib/permission-buttons.js";
import { FRAMEWORK_DIR, PROJECT_DIR } from "../core/config.js";
import { runGh } from "../core/gh-token.js";
import { PASS_SUB_REFUSED, PASS_TOOL } from "../core/session-permissions.js";
import { pauseRefusal, readPause } from "../features/tasks/pause.js";
import { writeBlocked } from "../features/tasks/tasks-store.blocked.js";
import { cwdRefusal, destructiveDeny, guardsBroken, realFolder, runOnce } from "./pass-tool.run.js";

/** The card's title. */
export const PASS_TITLE = "Run once, outside the flow's tools";

/** @typedef {import("../../lib/types.js").Reply} Reply */
/** @typedef {{ frameworkIssue: number, issue: number, command: string, cwd: string, refusal: string }} PassInput */
/** @typedef {import("./pass-tool.run.js").RunResult} RunResult */
/**
 * @typedef {{
 *   waitFor: import("../../lib/types.js").WaitFor,
 *   callers: import("../core/session-permissions.js").CallerQueue,
 *   send: (obj: import("../../lib/types.js").OutMsg) => void,
 *   log: (dir: string, obj: import("../../lib/types.js").OutMsg) => void,
 *   projectDir?: string,
 *   frameworkRepo?: () => string | null,
 *   gh?: (args: string[]) => { status: number | null, stdout: string, error?: Error },
 *   readPause?: typeof readPause,
 *   writeBlocked?: typeof writeBlocked,
 *   destructiveDeny?: typeof destructiveDeny,
 *   guardsBroken?: () => string | null,
 *   run?: (command: string, cwd: string) => Promise<RunResult>,
 * }} PassDeps
 */

/** @param {string} text */
const answer = (text) => ({ content: [{ type: /** @type {const} */ ("text"), text }] });

/** The refusal when framework issue `n` is not open in the framework's repo, else null.
 * @param {number} n @param {Required<PassDeps>} d @returns {string | null} */
function frameworkIssueRefusal(n, d) {
  if (!Number.isInteger(n) || n <= 0)
    return "There is no framework issue number. Find or file the framework issue for this gap first, then call the pass again. Nothing was run."; // prettier-ignore
  const repo = d.frameworkRepo();
  if (!repo)
    return "The framework's repo cannot be read from its checkout, so framework issue #" + n + " cannot be checked. Nothing was run."; // prettier-ignore
  const r = d.gh(["issue", "view", String(n), "--repo", repo, "--json", "state"]);
  let state = "";
  try {
    const parsed = /** @type {unknown} */ (JSON.parse(r.stdout));
    const got = /** @type {{ state?: unknown }} */ (parsed);
    if (r.status === 0 && typeof got.state === "string") state = got.state;
  } catch {
    /* not JSON: gh could not answer */
  }
  if (r.status !== 0 || r.error || !state)
    return `gh could not say whether framework issue #${n} is open in ${repo}. Nothing was run.`;
  if (state !== "OPEN")
    return `Framework issue #${n} is not open in ${repo} (it is ${state.toLowerCase()}). Nothing was run.`; // prettier-ignore
  return null;
}

/** The first refusal before any card, else null. @param {PassInput} input
 * @param {string} caller @param {Required<PassDeps>} d @returns {string | null} */
function refusalOf(input, caller, d) {
  if (caller !== "main") return PASS_SUB_REFUSED;
  const pause = d.readPause(d.projectDir);
  if (pause) return pauseRefusal("the pass tool", pause.since);
  const fw = frameworkIssueRefusal(input.frameworkIssue, d);
  if (fw) return fw;
  const where = cwdRefusal(input.cwd, d.projectDir);
  if (where) return where;
  const broken = d.guardsBroken();
  if (broken) return broken;
  const deny = d.destructiveDeny(input.command);
  if (deny)
    return `This command is one the destructive guards refuse, and a pass never runs it. Nothing was run.\n\n${deny}`; // prettier-ignore
  return null;
}

/** The answer after a run. @param {PassInput} req @param {RunResult} r @param {Required<PassDeps>} d */
function runAnswer(req, r, d) {
  const head = r.timedOut
    ? `The command ran past the time limit and was stopped (${Math.round(r.ms / 1000)} s).`
    : `Exit code ${r.code} after ${r.ms} ms.`;
  const out = r.output ? `\n\nOutput:\n${r.output}` : "\n\n(no output)";
  if (r.code !== 0) return `${head}${out}\n\nNothing else was done.`;
  const cleared = d.writeBlocked(req.issue, null);
  if ("list" in cleared) d.send({ type: "tasks", tasks: cleared.list });
  return (
    `${head}${out}\n\nRan once on the owner's approval. Call the flow's own tool for #${req.issue} ` +
    "again (for example publish): it checks what is true now. This pass wrote no QA, review or " +
    "publish receipt."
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
  const card = {
    toolName: PASS_TOOL,
    input: { title: PASS_TITLE, ...stored },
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
  d.log("auto", { type: "pass", phase: "outcome", approved: "owner", exit: r.code, ms: r.ms, timedOut: r.timedOut }); // prettier-ignore
  return answer(runAnswer(req, r, d));
}

/** The real dependencies, with `deps` over them. @param {PassDeps} deps @returns {Required<PassDeps>} */
function withDefaults(deps) {
  return {
    projectDir: PROJECT_DIR,
    frameworkRepo: () => frameworkRepo(FRAMEWORK_DIR),
    gh: runGh,
    readPause,
    writeBlocked,
    destructiveDeny,
    guardsBroken: () => guardsBroken(),
    run: (command, cwd) => runOnce(command, cwd),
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
      "Needs an OPEN framework issue for the gap (find or file it first). Never ask in chat and " +
      "never try another spelling of the refused command. Orchestrator only.",
    {
      frameworkIssue: z.number().int().describe("The open framework issue for this gap."),
      issue: z.number().int().describe("The project issue the refused step belongs to."),
      command: z.string().describe("The exact shell command, one string, as it was refused."),
      cwd: z.string().describe("The absolute folder to run it in (a folder of this project)."),
      refusal: z.string().describe("The refusal text the step got, pasted."),
    },
    async (input, extra) => pass(input, d.callers.take(PASS_TOOL, extra), d),
    { alwaysLoad: true },
  );
}
