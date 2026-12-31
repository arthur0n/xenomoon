// The in-process "ui" MCP server: the UI-facing SDK tools (forms, tasks, asks,
// promotions, Hermes, Kimi, Codex, autonomous, set-skill, publish, pr_comments, pass, reject_finding) the orchestrator and agents call. Built fresh per
// session because each tool closes over session-scoped senders/queues. Lives here, not inline in
// session.js, so that file stays under its line cap and the tool list has one obvious home.
import path from "node:path";
import { createSdkMcpServer } from "@anthropic-ai/claude-agent-sdk";
import { makeFormTool } from "./form-tool.js";
import { makeDesignTool } from "./design-tool.js";
import { makeTaskTool } from "./task-tool.js";
import { makeAskTool } from "./ask-tool.js";
import { makePromoteTool } from "./promote-tool.js";
import { makeHermesTool, makeHermesFeedbackTool } from "./hermes-tool.js";
import { makeKimiTool } from "./kimi-tool.js";
import { makeCodexTool } from "./codex-tool.js";
import { makeAutonomousTool } from "./autonomous-tool.js";
import { makeSetSkillTool } from "./set-skill-tool.js";
import { makeEpicTool } from "./epic-tool.js";
import { makePulseTool } from "./pulse-tool.js";
import { makeResearchCheckTool } from "./research-check-tool.js";
import { makePublishTool } from "./publish-tool.js";
import { makePrCommentsTool } from "./pr-comments-tool.js";
import { makeLibraryTool } from "./library-tool.js";
import { makePassTool } from "./pass-tool.js";
import { makeRejectFindingTool } from "./reject-finding-tool.js";
import { changeDirFor, repoChangeFolders } from "../features/library/change-folder.js";
import { readTasks, writeFlowRecord } from "../features/tasks/tasks-store.js";
import { postRecordComments } from "../features/tasks/record-comments.js";
import { editRecordOutside } from "../features/tasks/record-comments.edit.js";
import { readBuildOutside } from "../../lib/project-settings.js";
import { ownFolderLibrary } from "../../lib/own-folder-changes.js";
import { DOMAIN_PLUGIN_DIR, PROJECT_DIR } from "../core/config.js";
import { findByKey } from "../core/registry.js";
import { askSetupYes } from "../core/own-folder-gate.js";
import { toolIssueScope } from "./issue-ctx.js";
import { guardHeld } from "./held-guard.js";

/** `generated.by` of a record the session's library tool writes when the call carries no `_by`
 * (the caller's name, stamped by ui-control.js, gives `agent:<name>`). */
export const LIBRARY_BY = "agent:session";

/**
 * Build the in-process "ui" MCP server for one session. Deps are the session-scoped closures the
 * individual tools need (the message sender, the form waiter/queue, the inbox push, the
 * check-loop disarm) — passed in so this stays free of session lifecycle. `waitFor` also feeds
 * the Kimi tool: ACP permission requests from the external coder land on the session's one
 * permission gate, so its approvals render as ordinary inline cards.
 * @param {{
 *   waitFor: Parameters<typeof makeFormTool>[0],
 *   callers: Parameters<typeof makeFormTool>[1],
 *   send: Parameters<typeof makeTaskTool>[0],
 *   hermesPush: Parameters<typeof makeHermesTool>[1],
 *   disarm: Parameters<typeof makeAutonomousTool>[1],
 *   log: import("../core/connection.js").LiveSession["log"],
 *   key?: string,
 *   session?: import("../core/session-ref.js").SessionRef,
 * }} deps `key`: the session's LiveSession.key, to find the live session (its switches, the
 *   owner's requests); `session`: its SDK id, read at each call, the name the board gives the
 *   session (#327): a task, a goal, a question's asker, an issue's holder
 */
export function buildUiServer({ waitFor, callers, send, hermesPush, disarm, log, key, session }) {
  return createSdkMcpServer({
    name: "ui",
    version: "0.1.0",
    // A write on an issue another live session holds is refused before its handler runs (#271).
    tools: guardHeld(
      [
        makeFormTool(waitFor, callers, log),
        // The design tool reads the owner's switches of THIS session at call time (#222).
        makeDesignTool(waitFor, log, callers, undefined, undefined, undefined, () =>
          findByKey(key ?? null),
        ),
        makeTaskTool(send, key, undefined, session),
        makeAskTool(send, log, session),
        makePromoteTool(send),
        makeHermesTool(send, hermesPush),
        makeHermesFeedbackTool(send),
        makeKimiTool({ send, push: hermesPush, waitFor }),
        makeCodexTool(send, {}, session),
        makeAutonomousTool(send, disarm),
        makeSetSkillTool(),
        makeEpicTool(),
        makePulseTool(send),
        makeResearchCheckTool(),
        makePublishTool(send, {}, session, hermesPush), // its result comes back through the inbox (#345)
        makePrCommentsTool(send),
        makePassTool({ waitFor, callers, send, log }),
        makeRejectFindingTool({ callers, send }),
        makeLibraryTool({
          projectDir: PROJECT_DIR,
          changeDirFor: (issue) => changeDirFor(PROJECT_DIR, issue),
          repoFolders: (issue) => repoChangeFolders(PROJECT_DIR, issue),
          readTasks,
          repos: () => toolIssueScope().repos, // a repo key read as every tool reads it (#265)
          writeFlow: writeFlowRecord,
          broadcast: (tasks) => {
            send({ type: "tasks", tasks });
          },
          by: LIBRARY_BY,
          domainLibraryDir: path.join(DOMAIN_PLUGIN_DIR, "library"),
          // Built outside the hub (#294): each client record goes to the builder as an issue comment.
          buildOutside: () => readBuildOutside(PROJECT_DIR),
          postRecords: (issue) => postRecordComments(issue),
          editOutside: (input, write) => editRecordOutside(input, write),
          // A client record with no issue in the setup chat or on the owner's order (#334).
          ownFolder: (repo) => ownFolderLibrary(PROJECT_DIR, findByKey(key ?? null)?.id, repo),
          // The setup chat's card before such a write, the one the edit gate asks.
          askOwnFolder: (input) =>
            askSetupYes({
              toolName: "mcp__ui__library",
              input,
              agent: input._by ?? "main",
              autonomous: findByKey(key ?? null)?.session.autonomousActive === true,
              waitFor,
            }),
        }),
      ],
      session,
    ),
  });
}
