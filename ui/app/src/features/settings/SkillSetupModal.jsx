// The skill setup wizard (#skill-setup-modal). Rendered by the Settings window's Skills section
// (SkillsSection.jsx), which passes the /api/skills answer and is told when a save succeeded. Also
// exports the toggle list both draw. Rules: wizard-view.js; requests: skills-data.js.
import { useEffect, useRef, useState } from "react";
import { Modal } from "../../components/Modal.jsx";
import { modals } from "../../core/modals.js";
import { NONE_FOUND, toggle } from "./skills-view.js";
import {
  WIZARD_CONTEXTS,
  nextError,
  wizardBody,
  wizardLists,
  wizardSaveOutcome,
} from "./wizard-view.js";
import { skillsData } from "./skills-data.js";

/** @typedef {import("./skills-view.js").SkillsAnswer} SkillsAnswer */
/** @typedef {import("./skills-view.js").SkillList} SkillList */
/** @typedef {import("./skills-view.js").Draft} Draft */

const ROW_STYLE = { display: "flex", alignItems: "center", gap: "0.5rem", marginBottom: "0.25rem" };
const DESC_STYLE = { fontSize: "0.8em", marginLeft: "0.25rem" };
const LABEL_STYLE = { marginBottom: "0.25rem" };

/** The rows of one toggle list (renderSkillToggles / renderWizardToggles), or "None found.".
 * @param {{ list: SkillList, draft: Draft, onToggle: (name: string) => void }} props */
export function SkillToggleRows({ list, draft, onToggle }) {
  if (list.empty) return NONE_FOUND;
  return list.rows.map((r) => (
    <label key={r.name} className="form-label settings-toggle" style={ROW_STYLE}>
      <input
        type="checkbox"
        data-skill={r.name}
        checked={draft[r.name] === true}
        onChange={() => {
          onToggle(r.name);
        }}
      />
      <span>{r.name}</span>
      {r.descText !== null && (
        <span className="muted" style={DESC_STYLE}>
          {r.descText}
        </span>
      )}
    </label>
  ));
}

/** The wizard's content; mounted fresh on each open (no pick, step 1).
 * @param {{ skills: SkillsAnswer, onSaved: () => void }} props */
function SkillSetupBody({ skills, onSaved }) {
  const [pick, setPick] = useState("");
  const [step, setStep] = useState(1);
  const [error1, setError1] = useState("");
  const [error2, setError2] = useState("");
  const [lists, setLists] = useState(/** @type {ReturnType<typeof wizardLists> | null} */ (null));
  const alive = useRef(false);
  const savingRef = useRef(false); // refuses a second click before the re-render disables Save
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const next = () => {
    const err = nextError(pick);
    if (err) {
      setError1(err);
      return;
    }
    setLists(wizardLists(skills, pick));
    setStep(2);
  };

  const save = async () => {
    if (!lists || savingRef.current) return; // one request at a time
    savingRef.current = true;
    setSaving(true);
    setError2("");
    const result = await skillsData.saveSetup(
      wizardBody(pick, lists.builtinsDraft, lists.workspaceDraft),
    );
    savingRef.current = false; // the ref and state are fresh on each open (Modal unmounts)
    if (!alive.current) return;
    setSaving(false);
    const outcome = wizardSaveOutcome(result);
    if (outcome.kind === "error") {
      setError2(outcome.text);
      return;
    }
    modals.close("skill-setup");
    onSaved();
  };

  /** @param {"builtinsDraft" | "workspaceDraft"} which @param {string} name */
  const flip = (which, name) => {
    setLists((l) => (l ? { ...l, [which]: toggle(l[which], name) } : l));
  };

  return (
    <>
      <div id="skill-setup-step-1" style={step === 1 ? undefined : { display: "none" }}>
        <p className="modal-sub">What&apos;s your situation with this project?</p>
        {WIZARD_CONTEXTS.map((c) => (
          <label
            key={c.value}
            className="form-label settings-toggle"
            style={{ marginBottom: "0.5rem" }}
          >
            <input
              type="radio"
              name="skill-context"
              value={c.value}
              checked={pick === c.value}
              onChange={() => {
                setPick(c.value);
              }}
            />{" "}
            {c.label}
          </label>
        ))}
        <div className="modal-error" id="skill-setup-error-1">
          {error1}
        </div>
        <div className="modal-actions">
          <button
            className="btn ghost"
            id="skill-setup-cancel-1"
            type="button"
            onClick={() => {
              modals.close("skill-setup");
            }}
          >
            Cancel
          </button>
          <button className="btn primary" id="skill-setup-next" type="button" onClick={next}>
            Next →
          </button>
        </div>
      </div>
      <div id="skill-setup-step-2" style={step === 2 ? undefined : { display: "none" }}>
        <p className="modal-sub">
          Recommended for your context — adjust as needed. Restart the framework after saving.
        </p>
        <div id="skill-setup-builtins" style={{ marginBottom: "0.75rem" }}>
          <p className="form-label" style={LABEL_STYLE}>
            <strong>Built-in</strong>
          </p>
          <div id="skill-setup-builtins-list">
            {lists && (
              <SkillToggleRows
                list={lists.builtins}
                draft={lists.builtinsDraft}
                onToggle={(n) => {
                  flip("builtinsDraft", n);
                }}
              />
            )}
          </div>
        </div>
        <div id="skill-setup-workspace">
          <p className="form-label" style={LABEL_STYLE}>
            <strong>Workspace</strong>
          </p>
          <div id="skill-setup-workspace-list">
            {lists && (
              <SkillToggleRows
                list={lists.workspace}
                draft={lists.workspaceDraft}
                onToggle={(n) => {
                  flip("workspaceDraft", n);
                }}
              />
            )}
          </div>
        </div>
        <div className="modal-error" id="skill-setup-error-2">
          {error2}
        </div>
        <div className="modal-actions">
          <button
            className="btn ghost"
            id="skill-setup-back"
            type="button"
            onClick={() => {
              setStep(1);
            }}
          >
            ← Back
          </button>
          <button
            className="btn primary"
            id="skill-setup-save"
            type="button"
            disabled={saving}
            onClick={() => {
              void save();
            }}
          >
            Save
          </button>
        </div>
      </div>
    </>
  );
}

/** The wizard window "skill-setup". `skills` is the /api/skills answer it works from (the caller
 * opens the window only once it has one); `onSaved` runs after a successful save, once it closed.
 * @param {{ skills: SkillsAnswer | null, onSaved: () => void }} props */
export function SkillSetupModal({ skills, onSaved }) {
  return setupFrame(skills && <SkillSetupBody skills={skills} onSaved={onSaved} />);
}

/** The window's frame: around its content, and around its guard's message after a crash.
 * @param {import("react").ReactNode} m */
export const setupFrame = (m) => (
  <Modal name="skill-setup" id="skill-setup-modal" head="Skill Setup">
    {m}
  </Modal>
);
