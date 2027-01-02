// Form tool: a blocking question (pause, render, reply resumes)
// generalized to typed fields. The agent composes the form; the browser
// renders it; the submitted values return as the tool result.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { refuseQuestion } from "./question-gate.js";
import { FORM_TOOL } from "../core/config.js";
import { readTasks } from "../features/tasks/tasks-store.js";
import { questionIssue } from "../features/tasks/flow-task.js";
import { toolIssueScope } from "./issue-ctx.js";
import { MAX_TRADE_OFF, presetFields } from "../../lib/question-preset.js";
import { contextRefusal } from "../../lib/card-context.js";
import { confirmRefusal, pageFields } from "./form-tool.confirm.js";
import { ownerText, questionTexts } from "../../lib/db-ask.js";

/** An upside or downside input (#350); optional here, so the tool's own refusal answers a missing one.
 * @param {string} what */
const tradeOff = (what) =>
  z.string().optional().describe(`${what}, at most ${MAX_TRADE_OFF} characters`);

const FIELD = z.object({
  id: z.string().describe("Result key for this field (snake_case)"),
  label: z.string().describe("Label shown above the field"),
  type: z
    .enum(["text", "textarea", "number", "checkbox", "select", "multiselect", "note", "confirm"])
    .describe(
      '"note" is read-only (label = heading, value = body) and returns no value. "confirm" asks ' +
        "the owner to confirm the facts in the note above it, one per form; the tool writes its " +
        "picks (Right, Something is wrong, Not needed) and the pick returns under the field's id",
    ),
  options: z
    .array(
      z.object({
        label: z.string(),
        description: z
          .string()
          .optional()
          .describe(
            "Required: what picking this option does. The card shows it beside the option.",
          ),
        upside: tradeOff("Required: what the owner gains by this option"),
        downside: tradeOff("Required: what he loses by it"),
      }),
    )
    .optional()
    .describe("Choices — required for select/multiselect, refused on confirm, ignored otherwise"),
  placeholder: z.string().optional().describe("Hint text for text/textarea/number fields"),
  required: z.boolean().optional().describe("Block submission until answered"),
  value: z
    .union([z.string(), z.number(), z.boolean(), z.array(z.string())])
    .optional()
    .describe("Pre-filled value; array of option labels for multiselect; body text for a note"),
  upside: tradeOff("Required on a checkbox: what the owner gains by ticking it"),
  downside: tradeOff("Required on a checkbox: what he loses by ticking it"),
});

/** The field types the owner answers by a pick: each can be answered by Other instead (#288). */
const CHOICE_TYPES = new Set(["select", "multiselect"]);

/** The fields of a refusal: `select field "a", multiselect field "b"`.
 * @param {readonly { type: string, id: string }[]} fields */
const named = (fields) => fields.map((f) => `${f.type} field "${f.id}"`).join(", ");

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

/** @typedef {import("./form-tool.confirm.js").SentField} SentField */

/** The card check (#230, #350) on a form: its title is what it is about, its description why the
 * owner is asked now, each select and multiselect option's description what picking it does, with
 * its upside and downside; a tick box has its upside and downside on the field. Only a confirm
 * field (confirmRefusal) goes past it.
 * @param {{ title?: string, description?: string, fields?: SentField[] }} form
 * @returns {string | undefined} */
export function formRefusal({ title, description, fields = [] }) {
  const choices = fields.filter((f) => CHOICE_TYPES.has(f.type));
  // A choice with no option can never be answered: its required value has nothing to pick.
  const empty = choices.filter((f) => !f.options?.length);
  if (empty.length)
    return `form refused: the ${named(empty)} has no options; a choice needs at least one option. Nothing was shown.`; // prettier-ignore
  // A blank option label is recorded as "" and the required check reads it as missing: never submittable.
  const blank = choices.filter((f) => f.options?.some((o) => !o.label?.trim()));
  if (blank.length)
    return `form refused: the ${named(blank)} has an option with a blank label; every option needs a label. Nothing was shown.`; // prettier-ignore
  // Other is the form's own choice (#288): one, added by the card, never an option of a field.
  const reserved = choices.filter((f) => f.options?.some((o) => /^\s*other/i.test(o.label ?? "")));
  if (reserved.length)
    return `form refused: the field ${reserved.map((f) => `"${f.id}"`).join(", ")} has an option whose label starts with "Other". Every form already has one Other choice with a words box; leave it out. Nothing was shown.`; // prettier-ignore
  const badConfirm = confirmRefusal(fields);
  if (badConfirm) return badConfirm;
  const options = choices.flatMap((f) =>
    (f.options ?? []).map(({ description: meaning, ...o }) => ({ ...o, meaning })),
  );
  const ticks = fields
    .filter((f) => f.type === "checkbox")
    .map((f) => ({ label: f.label ?? f.id, upside: f.upside, downside: f.downside }));
  const refused = contextRefusal({ about: title, why: description, options, ticks });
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
      "each select and multiselect option does (its `description`), with its `upside` and " +
      "`downside` (what the owner gains and loses); a checkbox has both on the field. A form " +
      "without them is refused and nothing is shown. To have facts confirmed, put them in a " +
      "`note` and add one `confirm` field; a suggestion goes in a select with its upside and " +
      "downside. Every form shows one Other choice with a words box: never add an " +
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
        texts: questionTexts(input),
        log,
      });
      if (refused) return refused;
      const noContext = formRefusal(input);
      if (noContext) return { content: [{ type: "text", text: noContext }], isError: true };
      // Every form's card carries one Other choice with a words box (#288, FormCard.jsx): the owner
      // can always answer in his own words, also past a required choice. It replaces the old
      // "additional_feedback" field; its words come back as the reply's `other`.
      const fields = pageFields(Array.isArray(input.fields) ? input.fields : []);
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
