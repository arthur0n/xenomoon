// The skill setup wizard's rules (the pure half of renderWizardToggles, applyContext,
// saveSkillSetupWizard and the step-1 "Next" check in ui/client/features/settings/settings.js).
// Ticks live in the drafts of skills-view.js. No DOM, no request.
import { draftOverrides, skillList } from "./skills-view.js";

/** @typedef {import("./skills-view.js").SkillsAnswer} SkillsAnswer */
/** @typedef {import("./skills-view.js").SkillList} SkillList */
/** @typedef {import("./skills-view.js").Draft} Draft */
/** @typedef {import("./skills-view.js").Result} Result */

/** The step-1 radios (values and labels of ui/index.html #skill-setup-step-1). */
export const WIZARD_CONTEXTS = [
  { value: "new-project", label: "Starting a new project" },
  { value: "existing-project", label: "Joining or continuing an existing project" },
  { value: "new-to-claude", label: "New to Claude Code" },
];

export const PICK_ONE = "Please select an option.";
export const WIZARD_SAVE_FAILED = "Save failed — is the server running?";
/** Shown in the Skills window behind after a wizard save (the built-in list is emptied). */
export const AFTER_SETUP_WORKSPACE = "Restart the framework (npm start) to apply.";

/** The step-1 "Next" check: no context picked → the error text; otherwise null.
 * @param {string} context @returns {string | null} */
export const nextError = (context) => (context ? null : PICK_ONE);

/** @param {SkillList} list @param {string[]} recommended @returns {Draft} */
const recommendedDraft = (list, recommended) =>
  Object.fromEntries(list.rows.map((r) => [r.name, recommended.includes(r.name)]));

/** Step 2 for a context: built-ins without the names that are also workspace skills, the workspace
 * rows, each ticked when recommended for the context.
 * @param {SkillsAnswer} answer @param {string} context
 * @returns {{ builtins: SkillList, workspace: SkillList, builtinsDraft: Draft, workspaceDraft: Draft }} */
export function wizardLists(answer, context) {
  const recommended = answer.contexts?.[context] ?? [];
  const wsNames = new Set(answer.workspace.map((s) => s.name));
  const builtins = skillList(
    answer.builtins.filter((n) => !wsNames.has(n)).map((name) => ({ name, description: "" })),
  );
  const workspace = skillList(answer.workspace);
  return {
    builtins,
    workspace,
    builtinsDraft: recommendedDraft(builtins, recommended),
    workspaceDraft: recommendedDraft(workspace, recommended),
  };
}

/** The request body of POST /api/setup/skills: built-in rows then workspace rows, "on"/"off".
 * @param {string} context @param {Draft} builtins @param {Draft} workspace */
export const wizardBody = (context, builtins, workspace) => ({
  context,
  overrides: { ...draftOverrides(builtins), ...draftOverrides(workspace) },
});

/** After the save: a failed request → WIZARD_SAVE_FAILED; an `error` answer → its text; otherwise
 * close (the Skills window behind shows AFTER_SETUP_WORKSPACE while it loads /api/skills again,
 * then the rebuilt lists with that note above the workspace list).
 * @param {Result} result @returns {{ kind: "error", text: string } | { kind: "close" }} */
export function wizardSaveOutcome(result) {
  if (!result.ok || typeof result.data !== "object" || result.data === null)
    return { kind: "error", text: WIZARD_SAVE_FAILED };
  const error = /** @type {{ error?: string }} */ (result.data).error;
  return error ? { kind: "error", text: error } : { kind: "close" };
}
