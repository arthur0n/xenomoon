// The project pane of the side panel's last section: the "no project" banner and the Design /
// Agents / Skills / Tokens view. Mirrors renderBanner, renderDesign, renderAgents, renderSkills and
// newItemBtn in ui/client/features/project/project-tree.js; MoreSection.jsx mounts it.
import { useCallback } from "react";
import { useProject } from "../../core/project-info.js";
import { paint } from "../../../../client/features/agents/agents.js";
import { appendToComposer, fillComposer } from "../chat/composer-text.js";
import { NEW_PROMPTS, designRow, agentRow, bannerLines, rowKeys } from "./project-view.js";
import TokensPane from "./TokensPane.jsx";

/** @typedef {import("../../../../lib/types.js").ProjectState} ProjectState */
/** @typedef {"assets" | "agents" | "skills" | "tokens"} ProjectTab */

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

/** @param {{ project: ProjectState }} props */
function DesignView({ project }) {
  if (!project.designDocs.length) return <div className="tree-empty">no design docs yet</div>;
  const keys = rowKeys(project.designDocs.map((d) => d.path));
  return project.designDocs.map((d, i) => {
    const r = designRow(d);
    return (
      <div className="tree-item" key={keys[i]}>
        <span className="tree-item-path">{r.path}</span>
        <span className="desc">{r.desc}</span>
        <button
          className="tree-add-btn"
          title="Add to chat"
          onClick={(e) => {
            e.stopPropagation();
            appendToComposer(r.ref);
          }}
        >
          +
        </button>
      </div>
    );
  });
}

/** @param {{ kind: "agents" | "skills", label: string }} props */
function NewItemButton({ kind, label }) {
  return (
    <button
      className="new-item-btn"
      onClick={() => {
        fillComposer(NEW_PROMPTS[kind]);
      }}
    >
      + {label}
    </button>
  );
}

/** One agent row, painted by the old page's `paint` (idempotent under StrictMode).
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
      <NewItemButton kind="agents" label="new agent" />
    </>
  );
}

/** @param {{ project: ProjectState }} props */
function SkillsView({ project }) {
  const keys = rowKeys(project.skills);
  return (
    <>
      {!project.skills.length && <div className="tree-empty">none yet</div>}
      {project.skills.map((f, i) => (
        <div className="tree-item" key={keys[i]}>
          {f}
        </div>
      ))}
      <NewItemButton kind="skills" label="new skill" />
    </>
  );
}

/** @param {{ tab: ProjectTab, project: ProjectState | null }} props */
function TreeView({ tab, project }) {
  if (tab === "tokens") return <TokensPane />;
  if (!project) return null;
  if (tab === "agents") return <AgentsView project={project} />;
  if (tab === "skills") return <SkillsView project={project} />;
  return <DesignView project={project} />;
}

/** @param {{ tab: ProjectTab }} props */
export default function ProjectPane({ tab }) {
  const project = useProject();
  return (
    <>
      {project && <Banner project={project} />}
      <div id="project-tree">
        <TreeView tab={tab} project={project} />
      </div>
    </>
  );
}
