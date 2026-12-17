// The project's own skills (.claude/skills/ of the bound project) and the "+ new skill" button, shown
// in the Skills section of the Settings window. The button fills the composer with the starter
// prompt, then calls `onNew` (the window closes, so the composer is in view).
import { useProject } from "../../core/project-info.js";
import { fillComposer } from "../chat/composer-text.js";
import { NEW_PROMPTS, rowKeys } from "./project-view.js";

/** @param {{ onNew?: () => void }} props */
export default function ProjectSkills({ onNew }) {
  const project = useProject();
  const skills = project?.skills ?? [];
  const keys = rowKeys(skills);
  return (
    <div id="project-skills-list">
      {!skills.length && <div className="tree-empty">none yet</div>}
      {skills.map((f, i) => (
        <div className="tree-item" key={keys[i]}>
          {f}
        </div>
      ))}
      <button
        type="button"
        className="new-item-btn"
        id="new-skill-btn"
        onClick={() => {
          fillComposer(NEW_PROMPTS.skills);
          onNew?.();
        }}
      >
        + new skill
      </button>
    </div>
  );
}
