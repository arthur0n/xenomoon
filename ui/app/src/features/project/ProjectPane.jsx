// The project pane of the side panel's last section: the "no project" banner and the Agents list.
// MoreSection.jsx mounts it while the Agents tab is on.
import { useCallback } from "react";
import { useProject } from "../../core/project-info.js";
import { paint } from "../../core/agents.js";
import { fillComposer } from "../chat/composer-text.js";
import { NEW_PROMPTS, agentRow, bannerLines, rowKeys } from "./project-view.js";

/** @typedef {import("../../../../lib/types.js").ProjectState} ProjectState */

/** @param {{ project: ProjectState }} props */
function Banner({ project }) {
  const b = bannerLines(project);
  if (!b) return null;
  return (
    <div className="project-banner" id="project-banner">
      <strong>{b.title}</strong>
      <div className="banner-path">{b.path}</div>
      <div>{b.hint}</div>
      <div className="banner-code">
        {b.code.map((line) => (
          <div key={line}>{line}</div>
        ))}
      </div>
    </div>
  );
}

/** The "+ new agent" button: fills the composer with the starter prompt. */
function NewAgentButton() {
  return (
    <button
      type="button"
      className="new-item-btn"
      onClick={() => {
        fillComposer(NEW_PROMPTS.agents);
      }}
    >
      + new agent
    </button>
  );
}

/** One agent row, painted by `paint` (idempotent under StrictMode).
 * @param {{ agent: import("../../../../lib/types.js").AgentEntry }} props */
function AgentItem({ agent }) {
  const r = agentRow(agent);
  const ref = useCallback(
    /** @param {HTMLDivElement | null} node */ (node) => {
      if (node) paint(node, r.name);
    },
    [r.name],
  );
  return (
    <div className="tree-item agent-item" ref={ref}>
      <span className="agent-avatar">{r.sigil}</span>
      <span className="agent-item-name">{r.label}</span>
      <span className="desc">{r.desc}</span>
    </div>
  );
}

/** @param {{ project: ProjectState }} props */
function AgentsView({ project }) {
  const keys = rowKeys(project.agents.map((a) => a.name));
  return (
    <>
      {!project.agents.length && <div className="tree-empty">none yet</div>}
      {project.agents.map((a, i) => (
        <AgentItem key={keys[i]} agent={a} />
      ))}
      <NewAgentButton />
    </>
  );
}

export default function ProjectPane() {
  const project = useProject();
  return (
    <>
      {project && <Banner project={project} />}
      <div id="project-tree">{project && <AgentsView project={project} />}</div>
    </>
  );
}
