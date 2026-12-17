// The "Skills" section of the Settings window (SettingsModal.jsx): the session and agent skill
// toggles with their Save, then the project's own skills with "+ new skill", and the setup wizard, which
// it renders after its own content so the wizard stacks above the window and reads its /api/skills
// answer. Rules: skills-view.js; requests: skills-data.js; data and state: useSkills.js; agent rows:
// SkillsRows.jsx.
import { Fragment } from "react";
import { LoadError } from "../../components/LoadError.jsx";
import { WindowGuard } from "../../components/WindowGuard.jsx";
import { modals } from "../../core/modals.js";
import ProjectSkills from "../project/ProjectSkills.jsx";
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

const closeWindow = () => {
  modals.close("settings");
};

/** The section's content; mounted the first time the section shows after the window opens. */
export default function SkillsSection() {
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
        <strong>Session skills</strong> — game sessions default to framework-only skills. Opt in
        workspace and built-in skills below; changes take effect on the next session start.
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

      <hr className="settings-divider" />
      <p className="modal-sub">
        <strong>Project skills</strong> — the skills in this project&apos;s own folder.
      </p>
      <ProjectSkills onNew={closeWindow} />

      <div
        className="modal-error"
        id="skills-error"
        style={error.color ? { color: error.color } : undefined}
      >
        {error.text}
      </div>
      <div className="modal-actions">
        <button className="btn ghost" id="skills-cancel" onClick={closeWindow}>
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
