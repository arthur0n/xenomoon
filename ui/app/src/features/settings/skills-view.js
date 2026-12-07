// The Skills window's rules (the pure half of renderSkillToggles, collectOverrides, renderAgentSkills,
// collectAgentSkillChanges and saveSkills in ui/client/features/settings/settings.js). The old page
// keeps the ticks in DOM checkboxes; here they live in plain draft objects these functions create and
// read. No DOM, no request.

/** @typedef {{ name: string, description: string }} Skill */
/** @typedef {{ workspace: Skill[], builtins: string[], overrides: Record<string, string>, setupDone?: boolean, contexts?: Record<string, string[]> }} SkillsAnswer */
/** @typedef {{ name: string, model: string | null, skills: string[], core: string[] }} AgentSkills */
/** @typedef {{ agents: AgentSkills[], allSkills: string[] }} AgentSkillsAnswer */
/** @typedef {{ name: string, description: string, descText: string | null }} SkillRow */
/** @typedef {{ rows: SkillRow[], empty: boolean }} SkillList - empty: show "None found." */
/** @typedef {Record<string, boolean>} Draft - skill name → ticked, in row order */
/** @typedef {{ name: string, head: string, current: { skill: string, core: boolean }[], rest: string[], restLabel: string | null }} AgentBlock */
/** @typedef {{ agent: string, skill: string, on: boolean }} AgentSkillChange */
/** @typedef {{ ok: true, data: unknown } | { ok: false }} Result */

export const NONE_FOUND = "None found.";
export const SKILLS_LOAD_FAILED = "Couldn't load skills — is the server up to date?";
export const SKILLS_SAVE_FAILED = "Save failed — restart the UI server (npm start) and try again.";
export const SAVED_COLOR = "#6c6";

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === "object" && v !== null;

/** True when the /api/skills answer has the lists the window reads (the old page threw otherwise
 * and showed SKILLS_LOAD_FAILED). @param {unknown} a @returns {a is SkillsAnswer} */
export const isSkillsAnswer = (a) =>
  isObject(a) && Array.isArray(a["builtins"]) && Array.isArray(a["workspace"]);

/** @param {unknown} a @returns {a is AgentSkillsAnswer} */
export const isAgentSkillsAnswer = (a) =>
  isObject(a) && Array.isArray(a["agents"]) && Array.isArray(a["allSkills"]);

/** One toggle list: each row with its "— description" text (null when there is none).
 * @param {Skill[]} skills @returns {SkillList} */
export function skillList(skills) {
  const rows = skills.map((s) => ({
    name: s.name,
    description: s.description,
    descText: s.description ? `— ${s.description}` : null,
  }));
  return { rows, empty: rows.length === 0 };
}

/** The two session lists: built-ins (no description) and workspace skills.
 * @param {SkillsAnswer} answer @returns {{ builtins: SkillList, workspace: SkillList }} */
export function sessionLists(answer) {
  return {
    builtins: skillList(answer.builtins.map((name) => ({ name, description: "" }))),
    workspace: skillList(answer.workspace),
  };
}

/** The first draft of a list: a row is ticked when its override is "on".
 * @param {SkillList} list @param {Record<string, string>} overrides @returns {Draft} */
export function firstDraft(list, overrides) {
  return Object.fromEntries(list.rows.map((r) => [r.name, overrides[r.name] === "on"]));
}

/** A new draft with one row flipped. @param {Draft} draft @param {string} name @returns {Draft} */
export const toggle = (draft, name) => ({ ...draft, [name]: !draft[name] });

/** @param {Draft} draft @returns {Record<string, "on" | "off">} */
export const draftOverrides = (draft) =>
  Object.fromEntries(Object.entries(draft).map(([n, on]) => [n, on ? "on" : "off"]));

/** The overrides to save: framework "*" off, then built-ins, then workspace (a name in both: the
 * workspace tick wins, as the old object spread). @param {Draft} builtins @param {Draft} workspace */
export const sessionOverrides = (builtins, workspace) => ({
  "*": "off",
  ...draftOverrides(builtins),
  ...draftOverrides(workspace),
});

/** Per-agent blocks: head, current skills core first (stable), the rest behind "+ add a skill (n)".
 * @param {AgentSkillsAnswer} answer @returns {AgentBlock[]} */
export function agentBlocks(answer) {
  return answer.agents.map((agent) => {
    const coreSet = new Set(agent.core);
    const current = [...agent.skills]
      .sort((a, b) => Number(coreSet.has(b)) - Number(coreSet.has(a)))
      .map((skill) => ({ skill, core: coreSet.has(skill) }));
    const rest = answer.allSkills.filter((s) => !agent.skills.includes(s));
    return {
      name: agent.name,
      head: `${agent.name}${agent.model ? ` · ${agent.model}` : ""} — ${agent.skills.length}`,
      current,
      rest,
      restLabel: rest.length ? `+ add a skill (${rest.length})` : null,
    };
  });
}

/** The first per-agent draft: current skills ticked, the rest not.
 * @param {AgentSkillsAnswer} answer @returns {Record<string, Draft>} */
export function agentFirstDraft(answer) {
  return Object.fromEntries(
    agentBlocks(answer).map((b) => [
      b.name,
      Object.fromEntries([
        ...b.current.map((c) => [c.skill, true]),
        ...b.rest.map((s) => [s, false]),
      ]),
    ]),
  );
}

/** Flip one agent's skill; a core skill is locked (the same draft comes back).
 * @param {Record<string, Draft>} draft @param {AgentSkillsAnswer} answer
 * @param {string} agent @param {string} skill @returns {Record<string, Draft>} */
export function toggleAgentSkill(draft, answer, agent, skill) {
  if (answer.agents.find((a) => a.name === agent)?.core.includes(skill)) return draft;
  return { ...draft, [agent]: toggle(draft[agent] ?? {}, skill) };
}

/** Every (agent, skill) whose tick differs from the loaded state, in agent then row order.
 * @param {AgentSkillsAnswer} answer @param {Record<string, Draft>} draft @returns {AgentSkillChange[]} */
export function agentSkillChanges(answer, draft) {
  /** @type {AgentSkillChange[]} */
  const changes = [];
  for (const [i, b] of agentBlocks(answer).entries()) {
    const loaded = new Set(answer.agents[i]?.skills);
    for (const skill of [...b.current.map((c) => c.skill), ...b.rest]) {
      const on = draft[b.name]?.[skill] ?? loaded.has(skill);
      if (on !== loaded.has(skill)) changes.push({ agent: b.name, skill, on });
    }
  }
  return changes;
}

/** @typedef {{ builtins: SkillList, workspace: SkillList }} SessionLists */
/** @typedef {"loading" | "after-setup" | SessionLists} SessionState - "loading" also stands for a
 * failed load; "after-setup": a wizard save cleared the lists and /api/skills is loading again */

/** Whether Save may send the session overrides: POST /api/skills replaces the whole map, so only
 * when both lists loaded and the drafts were made from them (never while loading, after a failed
 * load, or after a wizard save until the reload finished); and one save at a time, so an older
 * save can never land after a newer one. @param {SessionState} session @param {boolean} saving */
export const canSaveSkills = (session, saving) => typeof session === "object" && !saving;

/** @typedef {{ kind: "error", text: string } | { kind: "saved-agents", text: string, color: string } | { kind: "close" }} SaveOutcome */

/** What the window does after a save: a failed request → SKILLS_SAVE_FAILED; the first `error`
 * of the answers; agent changes saved → a green note, the window stays open and the per-agent list
 * is loaded again; otherwise close. @param {Result[]} results @param {number} agentChanges
 * @returns {SaveOutcome} */
export function saveOutcome(results, agentChanges) {
  if (results.some((r) => !r.ok || !isObject(r.data)))
    return { kind: "error", text: SKILLS_SAVE_FAILED };
  const error = results
    .map((r) => (r.ok ? /** @type {{ error?: string }} */ (r.data).error : undefined))
    .find(Boolean);
  if (error) return { kind: "error", text: error };
  if (agentChanges)
    return {
      kind: "saved-agents",
      text: `✓ Saved ${agentChanges} agent-skill change(s) — restart the framework (npm start) to load them.`,
      color: SAVED_COLOR,
    };
  return { kind: "close" };
}
