// The 🧩 topbar button and the Skills window (#skills-btn, #skills-modal). The window renders the
// setup wizard after its own content, so the wizard stacks above it and reads its /api/skills answer.
// Rules: skills-view.js; requests: skills-data.js.
import { Fragment, useEffect, useRef, useState } from "react";
import { Modal } from "../../components/Modal.jsx";
import { WindowGuard } from "../../components/WindowGuard.jsx";
import { modals } from "../../core/modals.js";
import {
  agentBlocks,
  agentFirstDraft,
  agentSkillChanges,
  canSaveSkills,
  firstDraft,
  isAgentSkillsAnswer,
  isSkillsAnswer,
  saveOutcome,
  sessionLists,
  sessionOverrides,
  SKILLS_LOAD_FAILED,
  toggle,
  toggleAgentSkill,
} from "./skills-view.js";
import { AFTER_SETUP_WORKSPACE } from "./wizard-view.js";
import { skillsData } from "./skills-data.js";
import { SkillSetupModal, SkillToggleRows, setupFrame } from "./SkillSetupModal.jsx";

/** @typedef {import("./skills-view.js").SkillsAnswer} SkillsAnswer */
/** @typedef {import("./skills-view.js").AgentSkillsAnswer} AgentSkillsAnswer */
/** @typedef {import("./skills-view.js").Draft} Draft */
/** @typedef {import("./skills-view.js").SessionState} Session */

const LOADING = (
  <span className="muted" style={{ fontSize: "0.85em" }}>
    Loading…
  </span>
);
const LABEL_STYLE = { marginBottom: "0.25rem" };
const AGENT_ROW_STYLE = {
  display: "flex",
  alignItems: "center",
  gap: "0.5rem",
  margin: "0.1rem 0 0.1rem 0.5rem",
  fontSize: "0.88em",
};
const BLOCK_STYLE = {
  marginBottom: "0.6rem",
  paddingBottom: "0.4rem",
  borderBottom: "1px solid #2a2a2a",
};

/** The 🧩 button: opens the Skills window. */
export function SkillsButton() {
  return (
    <button
      className="icon-btn"
      id="skills-btn"
      type="button"
      title="Skills — which skills the session and agents load"
      aria-label="Open skills"
      onClick={() => {
        modals.open("skills");
      }}
    >
      🧩
    </button>
  );
}

/** One per-agent row (skillToggle). @param {{ agent: string, skill: string, checked: boolean,
 * core: boolean, onToggle: () => void }} props */
function AgentRow({ agent, skill, checked, core, onToggle }) {
  return (
    <label className="form-label settings-toggle" style={AGENT_ROW_STYLE}>
      <input
        type="checkbox"
        checked={checked}
        disabled={core}
        data-agent={agent}
        data-skill={skill}
        onChange={onToggle}
      />
      <span>{skill}</span>
      {core && (
        <span className="muted" style={{ fontSize: "0.8em" }}>
          core
        </span>
      )}
    </label>
  );
}

/** The per-agent blocks (renderAgentSkills). @param {{ answer: AgentSkillsAnswer,
 * draft: Record<string, Draft>, onToggle: (agent: string, skill: string) => void }} props */
function AgentBlocks({ answer, draft, onToggle }) {
  return agentBlocks(answer).map((b) => {
    /** @param {string} skill @param {boolean} core */
    const row = (skill, core) => (
      <AgentRow
        key={skill}
        agent={b.name}
        skill={skill}
        core={core}
        checked={draft[b.name]?.[skill] === true}
        onToggle={() => {
          onToggle(b.name, skill);
        }}
      />
    );
    return (
      <div key={b.name} style={BLOCK_STYLE}>
        <div className="form-label" style={{ marginBottom: "0.15rem" }}>
          {b.head}
        </div>
        {b.current.map((c) => row(c.skill, c.core))}
        {b.restLabel !== null && (
          <details>
            <summary
              className="muted"
              style={{ cursor: "pointer", fontSize: "0.82em", marginLeft: "0.5rem" }}
            >
              {b.restLabel}
            </summary>
            {b.rest.map((s) => row(s, false))}
          </details>
        )}
      </div>
    );
  });
}

/** The window's content; mounted fresh on each open. */
function SkillsBody() {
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

  useEffect(() => {
    alive.current = true;
    let live = true;
    void Promise.all([skillsData.loadSkills(), skillsData.loadAgentSkills()]).then(([s, a]) => {
      if (!live) return;
      if (!s.ok || !a.ok || !isSkillsAnswer(s.data) || !isAgentSkillsAnswer(a.data)) {
        setError({ text: SKILLS_LOAD_FAILED, color: "" });
        return;
      }
      fillSession(s.data);
      setAgents(a.data);
      setAgentDraft(agentFirstDraft(a.data));
    });
    return () => {
      live = false;
      alive.current = false;
      modals.close("skill-setup"); // the wizard lives inside this window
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
      modals.close("skills");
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

  // The wizard just wrote the overrides: show the restart text, then load /api/skills again and
  // rebuild the lists from it (so a Save never erases the opt-ins).
  const afterSetup = async () => {
    setSession("after-setup");
    setRestartNote(false);
    setBuiltins({});
    setWorkspace({});
    setWizardSkills(null);
    const s = await skillsData.loadSkills();
    if (!alive.current) return;
    if (!s.ok || !isSkillsAnswer(s.data)) {
      setError({ text: SKILLS_LOAD_FAILED, color: "" }); // Save stays blocked
      return;
    }
    fillSession(s.data);
    setRestartNote(true);
  };

  const lists = typeof session === "object" ? session : null;
  return (
    <>
      <p className="modal-sub">
        <strong>Skills</strong> — game sessions default to framework-only skills. Opt in workspace
        and built-in skills below; changes take effect on the next session start.
      </p>
      <p className="modal-sub muted">Framework skills (xenomoon) are always on.</p>
      <div
        className="modal-actions"
        style={{ justifyContent: "flex-start", marginBottom: "0.75rem" }}
      >
        <button
          className="btn ghost"
          id="skill-setup-open"
          type="button"
          onClick={() => {
            void openWizard();
          }}
        >
          Configure with wizard
        </button>
      </div>
      <div id="skills-builtins-section" style={{ marginBottom: "0.75rem" }}>
        <p className="form-label" style={LABEL_STYLE}>
          <strong>Built-in</strong>
        </p>
        <div id="skills-builtins-list">
          {lists && (
            <SkillToggleRows
              list={lists.builtins}
              draft={builtins}
              onToggle={(n) => {
                setBuiltins((d) => toggle(d, n));
              }}
            />
          )}
        </div>
      </div>
      <div id="skills-workspace-section">
        <p className="form-label" style={LABEL_STYLE}>
          <strong>Workspace</strong>
        </p>
        <div id="skills-workspace-list">
          {session === "loading" && LOADING}
          {session === "after-setup" && AFTER_SETUP_WORKSPACE}
          {lists && restartNote && (
            <p className="modal-sub muted" style={LABEL_STYLE}>
              {AFTER_SETUP_WORKSPACE}
            </p>
          )}
          {lists && (
            <SkillToggleRows
              list={lists.workspace}
              draft={workspace}
              onToggle={(n) => {
                setWorkspace((d) => toggle(d, n));
              }}
            />
          )}
        </div>
      </div>

      <hr className="settings-divider" />
      <p className="modal-sub">
        <strong>Agent skills</strong> — which framework skills each agent&apos;s index carries
        (expand an agent to toggle). Keep each under ~10; changes apply on the next session start.
      </p>
      <div id="agent-skills-list">
        {agents ? (
          <Fragment key={agentsGen}>
            <AgentBlocks
              answer={agents}
              draft={agentDraft}
              onToggle={(agent, skill) => {
                setAgentDraft((d) => toggleAgentSkill(d, agents, agent, skill));
              }}
            />
          </Fragment>
        ) : (
          LOADING
        )}
      </div>

      <div
        className="modal-error"
        id="skills-error"
        style={error.color ? { color: error.color } : undefined}
      >
        {error.text}
      </div>
      <div className="modal-actions">
        <button
          className="btn ghost"
          id="skills-cancel"
          onClick={() => {
            modals.close("skills");
          }}
        >
          Cancel
        </button>
        <button
          className="btn primary"
          id="skills-save"
          disabled={!canSaveSkills(session, saving)}
          onClick={() => {
            void save();
          }}
        >
          Save
        </button>
      </div>
      <WindowGuard name="skill-setup" part="Skill setup window" frame={setupFrame}>
        <SkillSetupModal
          skills={wizardSkills}
          onSaved={() => {
            void afterSetup();
          }}
        />
      </WindowGuard>
    </>
  );
}

/** The window's frame: around its content, and around its guard's message after a crash.
 * @param {import("react").ReactNode} m */
export const skillsFrame = (m) => (
  <Modal name="skills" id="skills-modal" head="Skills">
    {m}
  </Modal>
);

/** The Skills window "skills"; it also renders the setup wizard window "skill-setup" above it. */
export function SkillsModal() {
  return skillsFrame(<SkillsBody />);
}
