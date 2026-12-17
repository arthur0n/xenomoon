// The Skills section's data, as a hook (SkillsSection.jsx renders it): the load with its guards and
// Try again, the save, the agent-skills reload after a save and the same load again after the setup
// wizard. The cleanup makes every pending load stale and closes the nested setup window.
// Rules: skills-view.js; requests: skills-data.js.
import { useEffect, useRef, useState } from "react";
import { modals } from "../../core/modals.js";
import {
  agentFirstDraft,
  agentSkillChanges,
  canSaveSkills,
  firstDraft,
  isAgentSkillsAnswer,
  isSkillsAnswer,
  saveOutcome,
  sessionLists,
  sessionOverrides,
} from "./skills-view.js";
import { skillsData } from "./skills-data.js";

/** @typedef {import("./skills-view.js").SkillsAnswer} SkillsAnswer */
/** @typedef {import("./skills-view.js").AgentSkillsAnswer} AgentSkillsAnswer */
/** @typedef {import("./skills-view.js").Draft} Draft */
/** @typedef {import("./skills-view.js").SessionState} Session */

/** The Skills section's state and actions; call it once per open (the section mounts fresh the first
 * time it shows after the Settings window opens). */
export function useSkills() {
  const [session, setSession] = useState(/** @type {Session} */ ("loading"));
  const [builtins, setBuiltins] = useState(/** @type {Draft} */ ({}));
  const [workspace, setWorkspace] = useState(/** @type {Draft} */ ({}));
  const [agents, setAgents] = useState(/** @type {AgentSkillsAnswer | null} */ (null));
  const [agentDraft, setAgentDraft] = useState(/** @type {Record<string, Draft>} */ ({}));
  const [agentsGen, setAgentsGen] = useState(0);
  const [wizardSkills, setWizardSkills] = useState(/** @type {SkillsAnswer | null} */ (null));
  const [error, setError] = useState({ text: "", color: "" });
  const [restartNote, setRestartNote] = useState(false);
  const alive = useRef(false);
  // One save at a time: the ref refuses a second click before React re-renders the button;
  // the state disables it. Both start fresh on each open (Modal renders nothing while closed).
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);

  /** The session lists and their drafts from one /api/skills answer; the lists go in last, so
   * canSaveSkills never sees lists whose drafts are not set yet. @param {SkillsAnswer} answer */
  const fillSession = (answer) => {
    const lists = sessionLists(answer);
    setBuiltins(firstDraft(lists.builtins, answer.overrides));
    setWorkspace(firstDraft(lists.workspace, answer.overrides));
    setWizardSkills(answer);
    setSession(lists);
  };

  // The section's load: both GETs; either failing fails it. One at a time (a "Try again" while a load
  // runs sends nothing) unless `supersede` (the wizard's reload: the running load goes stale), and
  // only the newest load writes (the cleanup makes every pending one stale). True: lists filled.
  const loadGen = useRef(0);
  const loadingRef = useRef(false);
  const [retrying, setRetrying] = useState(false);
  const noteDue = useRef(false); // the wizard saved: the next good load shows the restart note
  /** @param {boolean} [supersede] @returns {Promise<boolean>} */
  const load = async (supersede = false) => {
    if (loadingRef.current && !supersede) return false;
    loadingRef.current = true;
    const mine = ++loadGen.current;
    setRetrying(true);
    const [s, a] = await Promise.all([skillsData.loadSkills(), skillsData.loadAgentSkills()]);
    if (mine !== loadGen.current) return false;
    loadingRef.current = false;
    setRetrying(false);
    if (!s.ok || !a.ok || !isSkillsAnswer(s.data) || !isAgentSkillsAnswer(a.data)) {
      setSession("failed");
      return false;
    }
    fillSession(s.data);
    setAgents(a.data);
    setAgentDraft(agentFirstDraft(a.data));
    if (noteDue.current) setRestartNote(true);
    noteDue.current = false;
    return true;
  };

  useEffect(() => {
    alive.current = true;
    void load();
    return () => {
      loadGen.current++;
      loadingRef.current = false;
      alive.current = false;
      modals.close("skill-setup"); // the wizard lives inside this section
    };
  }, []);

  const save = async () => {
    // The POST replaces every override: never from empty drafts, never two at once.
    if (!canSaveSkills(session, savingRef.current)) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await sendSave();
    } finally {
      savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  };

  const sendSave = async () => {
    setError({ text: "", color: "" });
    const changes = agents ? agentSkillChanges(agents, agentDraft) : [];
    const results = await Promise.all([
      skillsData.saveSkills(sessionOverrides(builtins, workspace)),
      ...(changes.length ? [skillsData.saveAgentSkills(changes)] : []),
    ]);
    if (!alive.current) return;
    const outcome = saveOutcome(results, changes.length);
    if (outcome.kind === "close") {
      modals.close("settings");
      return;
    }
    if (outcome.kind === "saved-agents") {
      const fresh = await skillsData.loadAgentSkills();
      if (!alive.current) return;
      if (fresh.ok && isAgentSkillsAnswer(fresh.data)) {
        setAgents(fresh.data);
        setAgentDraft(agentFirstDraft(fresh.data));
        setAgentsGen((g) => g + 1); // rebuilt like the old list: every "+ add" closed again
      }
      setError({ text: outcome.text, color: outcome.color });
      return;
    }
    setError({ text: outcome.text, color: "" });
  };

  const openWizard = async () => {
    if (wizardSkills) {
      modals.open("skill-setup");
      return;
    }
    const s = await skillsData.loadSkills();
    if (!alive.current || !s.ok || !isSkillsAnswer(s.data)) return;
    setWizardSkills(s.data);
    modals.open("skill-setup");
  };

  // The wizard just wrote the overrides: clear the lists, then run the section's load for both lists
  // (a running one goes stale, so its pre-wizard drafts never land and a Save never erases the
  // opt-ins). A failed reload is "failed" (Try again, Save blocked); the note shows after the next
  // good load, also one started by "Try again".
  const afterSetup = async () => {
    setSession("after-setup");
    setRestartNote(false);
    setBuiltins({});
    setWorkspace({});
    setAgents(null);
    setWizardSkills(null);
    noteDue.current = true;
    await load(true);
  };

  const lists = typeof session === "object" ? session : null;
  return {
    session,
    lists,
    builtins,
    setBuiltins,
    workspace,
    setWorkspace,
    agents,
    agentDraft,
    setAgentDraft,
    agentsGen,
    wizardSkills,
    error,
    restartNote,
    saving,
    retrying,
    load,
    save,
    openWizard,
    afterSetup,
  };
}
