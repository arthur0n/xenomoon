// The 🧩 topbar button and the Skills window (#skills-btn, #skills-modal). The window renders the
// setup wizard after its own content, so the wizard stacks above it and reads its /api/skills answer.
// Rules: skills-view.js; requests: skills-data.js; data and state: useSkills.js; agent rows: SkillsRows.jsx.
import { Fragment } from "react";
import { LoadError } from "../../components/LoadError.jsx";
import { Modal } from "../../components/Modal.jsx";
import { WindowGuard } from "../../components/WindowGuard.jsx";
import { modals } from "../../core/modals.js";
import { canSaveSkills, SKILLS_LOAD_FAILED, toggle, toggleAgentSkill } from "./skills-view.js";
import { AFTER_SETUP_WORKSPACE } from "./wizard-view.js";
import { SkillSetupModal, SkillToggleRows, setupFrame } from "./SkillSetupModal.jsx";
import { AgentBlocks } from "./SkillsRows.jsx";
import { useSkills } from "./useSkills.js";

const LOADING = (
  <span className="muted" style={{ fontSize: "0.85em" }}>
    Loading…
  </span>
);
const LABEL_STYLE = { marginBottom: "0.25rem" };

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

/** The window's content; mounted fresh on each open. */
function SkillsBody() {
  const {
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
  } = useSkills();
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
          (session === "loading" || session === "after-setup") && LOADING
        )}
      </div>
      {session === "failed" && (
        <LoadError
          message={SKILLS_LOAD_FAILED}
          busy={retrying}
          onRetry={() => {
            void load();
          }}
        />
      )}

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
