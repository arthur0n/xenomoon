// Form tool: a blocking question (pause, render, reply resumes)
// generalized to typed fields. The agent composes the form; the browser
// renders it; the submitted values return as the tool result.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { refuseQuestion } from "./question-gate.js";
import { FORM_TOOL } from "../core/config.js";
import { readTasks } from "../features/tasks/tasks-store.js";
import { questionIssue } from "../features/tasks/flow-task.js";
import { presetFields } from "../../lib/question-preset.js";
import { toolIssueScope } from "./issue-ctx.js";
import { contextRefusal } from "../../lib/card-context.js";
import { ownerText } from "../../lib/db-ask.js";

const FIELD = z.object({
  id: z.string().describe("Result key for this field (snake_case)"),
  label: z.string().describe("Label shown above the field"),
  type: z
    .enum(["text", "textarea", "number", "checkbox", "select", "multiselect", "note"])
    .describe('"note" is read-only (label = heading, value = body) and returns no value'),
  options: z
    .array(
      z.object({
        label: z.string(),
        description: z
          .string()
          .optional()
          .describe(
            "What picking this option does. Required on every select option: the card shows " +
              "it beside the option, and a select option without it is refused.",
          ),
      }),
    )
    .optional()
    .describe("Choices — required for select/multiselect, ignored otherwise"),
  placeholder: z.string().optional().describe("Hint text for text/textarea/number fields"),
  required: z.boolean().optional().describe("Block submission until answered"),
  value: z
    .union([z.string(), z.number(), z.boolean(), z.array(z.string())])
    .optional()
    .describe("Pre-filled value; array of option labels for multiselect; body text for a note"),
});

/** The field types the owner answers by a pick: each can be answered by Other instead (#288). */
const CHOICE_TYPES = new Set(["select", "multiselect"]);

/** The tool result of the owner's reply: the field values as JSON; with Other (#288) his words
 * first, apart from the values, and a line that Other approves nothing.
 * @param {import("../../lib/types.js").Reply | undefined} reply @returns {string} */
export function formResultText(reply) {
  if (reply?.cancelled) return "User dismissed the form without answering.";
  const values = JSON.stringify(reply?.values ?? {}, null, 2);
  const other = typeof reply?.other === "string" ? reply.other.trim() : "";
  if (!other) return values;
  return (
    `The owner answered Other: his words are his answer. Other approves nothing: act on his words.\n` +
    `His words: ${other}\nThe fields as he left them (a pick here is not a yes):\n${values}`
  );
}

/** The card check (#230) on a form: its title is what it is about, its description why the owner
 * is asked now, and each select option's description what picking it does.
 * @param {import("../../lib/types.js").FormSpec} form @returns {string | undefined} */
export function formRefusal({ title, description, fields = [] }) {
  // A select with no option can never be answered: its required value has nothing to pick.
  const empty = fields.filter((f) => f.type === "select" && !f.options?.length);
  if (empty.length)
    return `form refused: the select field ${empty.map((f) => `"${f.id}"`).join(", ")} has no options; a select needs at least one option. Nothing was shown.`; // prettier-ignore
  // A blank option label is recorded as "" and the required check reads it as missing: never submittable.
  const blank = fields.filter(
    (f) => f.type === "select" && f.options?.some((o) => !o.label?.trim()),
  );
  if (blank.length)
    return `form refused: the select field ${blank.map((f) => `"${f.id}"`).join(", ")} has an option with a blank label; every select option needs a label. Nothing was shown.`; // prettier-ignore
  // Other is the form's own choice (#288): one, added by the card, never an option of a field.
  const reserved = fields.filter(
    (f) => CHOICE_TYPES.has(f.type) && f.options?.some((o) => /^\s*other/i.test(o.label ?? "")),
  );
  if (reserved.length)
    return `form refused: the field ${reserved.map((f) => `"${f.id}"`).join(", ")} has an option whose label starts with "Other". Every form already has one Other choice with a words box; leave it out. Nothing was shown.`; // prettier-ignore
  const options = fields
    .filter((f) => f.type === "select")
    .flatMap((f) => (f.options ?? []).map((o) => ({ label: o.label, meaning: o.description })));
  const refused = contextRefusal({ about: title, why: description, options });
  return refused && `${refused} On a form, "about" is the title, "why" the form's description and an option's "meaning" its description.`; // prettier-ignore
}

/**
 * @param {import("../../lib/types.js").WaitFor} waitFor
 * @param {import("../core/session-permissions.js").CallerQueue} callers
 * @param {import("../core/connection.js").LiveSession["log"]} log
 */
export function makeFormTool(waitFor, callers, log) {
  return tool(
    "form",
    "FOREGROUND ONLY. Show the user a form and BLOCK until they submit — so a backgrounded / " +
      "headless agent cannot use this (the call auto-denies, since there is no interactive " +
      "approver to receive the reply). If you are running in the background, use `mcp__ui__ask` " +
      "instead: it posts your question to the task panel and returns immediately. " +
      "Use this (foreground) over mcp__ui__ask when you " +
      "need typed input (free text, numbers, toggles) or several answers in one go. The " +
      "session pauses until they submit; answers come back as JSON keyed by field id. " +
      "Keep forms short — ask only what you need to proceed. For an approval or a multi-item " +
      "decision, put a read-only `note` field before each decision field: its label is the " +
      "heading and its value the body (the problem and the proposed change), so the user sees " +
      "what they are deciding before they answer. A `note` returns no value and never blocks " +
      "submission. A question that names an issue is refused when that issue is not at an " +
      "owner stop. Every form must say why the owner is asked now (`description`) and what " +
      "each select option does (its `description`): a form without them is refused and " +
      "nothing is shown. Every form shows one Other choice with a words box: never add an " +
      'option whose label starts with "Other" (refused). An Other answer comes back as his ' +
      "words apart from the field values; it approves nothing: act on his words.",
    {
      title: z.string().describe("Card header, a few words: what the form is about"),
      description: z
        .string()
        .optional()
        .describe(
          "Required: why the owner is asked now, one line under the title. A form without it " +
            "is refused.",
        ),
      fields: z.array(FIELD).min(1).max(10).describe("Fields in display order"),
      submitLabel: z.string().optional().describe('Submit button label, default "Submit"'),
      issue: z
        .union([z.number(), z.string()])
        .optional()
        .describe(
          "The issue this question is about; a question about an issue's work must name it. " +
            "With two or more issues open, only the main session asks without one.",
        ),
    },
    async ({ issue, ...input }, extra) => {
      // canUseTool stored this call's agent under its tool_use id (extra._meta). Taken before
      // the gate so a refused form still consumes its entry.
      const agent = callers.take(FORM_TOOL, extra);
      const refused = await refuseQuestion({
        issue,
        toolName: FORM_TOOL,
        agent,
        question: input.title,
        text: ownerText(input),
        log,
      });
      if (refused) return refused;
      const noContext = formRefusal(input);
      if (noContext) return { content: [{ type: "text", text: noContext }], isError: true };
      // Every form's card carries one Other choice with a words box (#288, FormCard.jsx): the owner
      // can always answer in his own words, also past a required choice. It replaces the old
      // "additional_feedback" field; its words come back as the reply's `other`.
      const fields = Array.isArray(input.fields) ? [...input.fields] : [];
      // The card carries the issue the gate judged it as: the named one, else the one open flow
      // issue (#211), so the hub row and its notification name it.
      const asked = presetFields({ issue: questionIssue(readTasks(), issue, toolIssueScope()) });
      const reply = await waitFor("form", { input: { ...input, fields, ...asked }, agent });
      return { content: [{ type: "text", text: formResultText(reply) }] };
    },
    // The owner-facing question tools must always be loaded: tool search never defers this schema.
    { alwaysLoad: true },
  );
}
