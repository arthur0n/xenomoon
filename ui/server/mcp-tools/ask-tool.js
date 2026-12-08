// Ask tool: an ASYNC human-gate for background workers. Unlike mcp__ui__form
// (which pauses the session until the browser replies — impossible for a
// fire-and-forget background sub-agent, whose tool calls have no interactive
// approver), this files the question onto the persistent board as an
// owner:"user" item and returns IMMEDIATELY. The user answers it inline in the
// UI; the orchestrator reads the answer on a later turn and relays/acts on it.
// Use it from a backgrounded agent that hits a human decision; foreground agents
// should still use mcp__ui__form (a real, blocking form) instead.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { addQuestion } from "../features/tasks/tasks-store.js";
import { refuseQuestion } from "./question-gate.js";
import { PROJECT_DIR } from "../core/config.js";
import { projectConfig } from "../cli/issuekit-lib.js";
import { resolveGithubContext } from "../../lib/github-context.js";
import { howFarOptions, readWaysOfWorking, SETUP_QUESTIONS } from "../../lib/ways-of-working.js";
import { presetFields } from "../../lib/question-preset.js";
import { assertIdentityCurrent } from "../core/gh-token.js";

/** @typedef {import("../../lib/types.js").QuestionPreset} QuestionPreset */
/** @typedef {{ question?: string, recommendation?: string, defaultAction?: string, options?: string[], issue?: number | string, repo?: string, kind?: QuestionPreset }} AskInput */
/** @typedef {{ content: { type: "text", text: string }[], isError: true }} ErrorResult */
/** @typedef {{ text: string, options: { label: string, meaning: string }[], preset: { preset: QuestionPreset, repo?: string, issue?: number } }} BuiltPreset */

/** @param {string} text @returns {ErrorResult} */
const fail = (text) => ({ content: [{ type: "text", text }], isError: true });

/** The repo holding the project's issues (`owner/name`), resolved on every call (#140): the
 * settings' `github.issuesRepo`, else the code repo issuekit names (workspace child, else
 * `.issuekit.json` repo), else null when none is named. A binding that exists but cannot be read
 * is an error naming its file, never "no repo". @returns {{ repo: string | null } | ErrorResult} */
function projectRepo() {
  try {
    const config = (/** @type {string} */ dir) => projectConfig(dir);
    const ctx = resolveGithubContext(PROJECT_DIR, { config });
    assertIdentityCurrent(ctx.github); // a token of a user the settings no longer name (#140)
    return { repo: ctx.issuesRepo };
  } catch (e) {
    return fail(
      `ask refused: the project's GitHub binding could not be read: ${/** @type {Error} */ (e).message}`,
    );
  }
}

/** The repo a preset question carries: the explicit `repo` input, else the project's.
 * @param {AskInput} input @returns {{ repo?: string } | ErrorResult} */
function presetRepo(input) {
  if (input.repo !== undefined) {
    const repo = presetFields({ repo: input.repo }).repo;
    return repo ? { repo } : fail(`ask refused: repo "${input.repo}" is not owner/name.`);
  }
  const found = projectRepo();
  if ("isError" in found) return found;
  return found.repo ? { repo: found.repo } : {};
}

/** The question, options and preset fields of a preset kind, built here, never by the agent.
 * @param {AskInput & { kind: QuestionPreset }} input @returns {BuiltPreset | ErrorResult} */
function buildPreset(input) {
  const { kind } = input;
  const written = ["question", "options", "recommendation", "defaultAction"].filter(
    (k) => input[/** @type {keyof AskInput} */ (k)] !== undefined,
  );
  if (written.length) {
    return fail(
      `ask refused: kind "${kind}" builds its own question and options; drop ${written.join(", ")} ` +
        `and call with kind + issue only (and repo when the project names no single repo).`,
    );
  }
  const r = presetRepo(input);
  if ("isError" in r) return r;
  const issue = presetFields({ issue: input.issue }).issue;
  if (kind === "how-far") {
    if (!issue) return fail('ask refused: kind "how-far" needs the issue number (issue: <n>).');
    if (!r.repo) {
      return fail(
        'ask refused: kind "how-far" needs the repo; this project names no single repo, pass repo: "owner/name".',
      );
    }
    const options = howFarOptions(readWaysOfWorking(PROJECT_DIR)).map(({ label, meaning }) => ({
      label,
      meaning,
    }));
    return {
      text: `How far does #${issue} go?`,
      options,
      preset: { preset: kind, repo: r.repo, issue },
    };
  }
  const ways = readWaysOfWorking(PROJECT_DIR);
  if (ways) {
    return fail(
      `ask refused: the way of working is already recorded: ${ways.way}, main \`${ways.main}\`` +
        (ways.develop ? `, develop \`${ways.develop}\`` : "") +
        `, go live ${ways.goLive}. Do not ask it again.`,
    );
  }
  const q = SETUP_QUESTIONS[kind];
  return {
    text: q.question,
    options: q.options.map(({ label, meaning }) => ({ label, meaning })),
    preset: { preset: kind, ...(r.repo ? { repo: r.repo } : {}), ...(issue ? { issue } : {}) },
  };
}

/**
 * @param {(obj: import("../../lib/types.js").OutMsg) => void} send
 * @param {import("../core/connection.js").LiveSession["log"]} log
 */
export function makeAskTool(send, log) {
  return tool(
    "ask",
    "The BACKGROUND counterpart to mcp__ui__form. Ask the user a question WITHOUT blocking — " +
      "files it onto the task board (the task panel) for " +
      "them to answer asynchronously, and returns immediately. Use this from " +
      "background/autonomous/headless work where you can't pause for a reply; the orchestrator " +
      "relays the answer on a later turn. Do NOT wait on it — file the question, then " +
      "continue with your best judgment or wrap up. (Foreground agents that can pause " +
      "should use mcp__ui__form instead.) A question that names an issue is refused when that " +
      "issue is not at an owner stop. Fixed owner questions: pass `kind` (how-far + issue; way or " +
      "go-live when the project has no recorded way of working) and nothing else; the tool writes " +
      "the question and its options.",
    {
      kind: z
        .enum(["how-far", "way", "go-live"])
        .optional()
        .describe(
          "A fixed owner question the tool builds: how-far (needs issue), way, go-live. With a kind, " +
            "do not pass question, options, recommendation or defaultAction.",
        ),
      repo: z
        .string()
        .optional()
        .describe(
          "owner/name, only with kind, when the project names no single repo (a workspace).",
        ),
      question: z
        .string()
        .optional()
        .describe("The single question to put to the user (required without kind)."),
      // Ask-shape contract (D9): three bands — human GATES (commit/ship/promote/scope)
      // must ask; PROCEDURE (how to run something, which of two equivalent paths) must
      // NOT ask — pick the default and proceed; the judgment middle asks ONLY with a
      // recommendation. An ask with no recommendation is a hedge, not a question.
      recommendation: z
        .string()
        .optional()
        .describe(
          "REQUIRED without kind: your recommended answer + the one-line why. Decide first, then ask to confirm — " +
            "never offload an open decision. If you cannot form a recommendation, you are missing " +
            "context an agent should go get instead.",
        ),
      defaultAction: z
        .string()
        .optional()
        .describe(
          "What you proceed with if no answer arrives (this tool is non-blocking — state the path you take meanwhile).",
        ),
      options: z
        .array(z.string())
        .optional()
        .describe("Optional suggested answers the user can pick with one click."),
      issue: z
        .union([z.number(), z.string()])
        .optional()
        .describe(
          "The issue this question is about; a question about an issue's work must name it.",
        ),
      // Internal: the creating agent, set by the server (canUseTool) — do not set it yourself.
      _by: z.string().optional().describe("internal — server-set; ignore"),
    },
    async (input) => {
      if (input.kind) return askPreset(send, log, { ...input, kind: input.kind });
      if (!input.question || !input.recommendation) {
        return fail(
          "ask refused: a free question needs question and recommendation (your recommended answer + why).",
        );
      }
      // canUseTool stamps `_by` for foreground callers; a backgrounded sub-agent is
      // granted by the allow-subagent-ui-control hook (which bypasses canUseTool), so
      // `_by` is absent here — attribute it to "background" (the bridge's own label).
      const refused = refuseQuestion({
        issue: input.issue,
        toolName: "mcp__ui__ask",
        agent: input._by ?? "background",
        question: input.question,
        log,
      });
      if (refused) return refused;
      const text =
        input.question +
        `\n→ recommend: ${input.recommendation}` +
        (input.defaultAction ? ` (proceeding with: ${input.defaultAction})` : "");
      const list = addQuestion(
        text,
        input.options,
        input._by ?? "background",
        new Date().toISOString(),
      );
      send({ type: "tasks", tasks: list });
      return FILED;
    },
    // The owner-facing question tools must always be loaded: tool search never defers this schema.
    { alwaysLoad: true },
  );
}

const FILED = {
  content: [
    {
      type: /** @type {const} */ ("text"),
      text:
        "Question filed to the board for the user to answer asynchronously. " +
        "Do not wait — continue or wrap up; the orchestrator will relay the answer later.",
    },
  ],
};

/** A preset ask: built, gated like a free question that names its issue, then filed.
 * @param {(obj: import("../../lib/types.js").OutMsg) => void} send
 * @param {import("../core/connection.js").LiveSession["log"]} log
 * @param {AskInput & { kind: QuestionPreset, _by?: string }} input */
function askPreset(send, log, input) {
  const built = buildPreset(input);
  if ("isError" in built) return built;
  const agent = input._by ?? "background";
  const refused = refuseQuestion({
    issue: input.issue,
    toolName: "mcp__ui__ask",
    agent,
    question: built.text,
    log,
  });
  if (refused) return refused;
  const list = addQuestion(
    built.text,
    built.options,
    agent,
    new Date().toISOString(),
    built.preset,
  );
  send({ type: "tasks", tasks: list });
  return FILED;
}
