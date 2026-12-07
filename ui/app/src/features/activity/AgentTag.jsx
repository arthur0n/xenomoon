// One agent's tag in the activity log (activity-log.js:15-23): `span.agent-tag` painted by the old
// page's `paint`, the full label on hover, then the sigil and the role. The ref callback changes
// only with `name`; painting is idempotent under StrictMode.
import { useCallback } from "react";
import { paint } from "../../../../client/features/agents/agents.js";
import { agentTag } from "./activity-view.js";

/** @param {{ name: string }} props */
export default function AgentTag({ name }) {
  const ref = useCallback(
    /** @param {HTMLSpanElement | null} node */ (node) => {
      if (node) paint(node, name);
    },
    [name],
  );
  const tag = agentTag(name);
  return (
    <span className="agent-tag" ref={ref} title={tag.title}>
      <span className="agent-tag-sigil">{tag.sigil}</span>
      <span className="agent-tag-role">{tag.role}</span>
    </span>
  );
}
