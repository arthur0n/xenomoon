// The per-agent rows of the Settings window's Skills section (SkillsSection.jsx): one block per agent, its current
// skills, and the rest under a "+ add" fold. Rules: skills-view.js (agentBlocks).
import { agentBlocks } from "./skills-view.js";

/** @typedef {import("./skills-view.js").AgentSkillsAnswer} AgentSkillsAnswer */
/** @typedef {import("./skills-view.js").Draft} Draft */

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
export function AgentBlocks({ answer, draft, onToggle }) {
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
