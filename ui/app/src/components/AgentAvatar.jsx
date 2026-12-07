// An agent's avatar: `span.agent-avatar` with the agent's initial, painted by `paint`
// (data-agent + --agent-color, core/agents.js). The ref callback changes
// only with `agent`; painting is idempotent, so StrictMode's extra attach is harmless.
import { useCallback } from "react";
import { agentInitial, paint } from "../core/agents.js";

/** @param {{ agent: string }} props */
export default function AgentAvatar({ agent }) {
  const ref = useCallback(
    /** @param {HTMLSpanElement | null} node */ (node) => {
      if (node) paint(node, agent);
    },
    [agent],
  );
  return (
    <span className="agent-avatar" ref={ref}>
      {agentInitial(agent)}
    </span>
  );
}
