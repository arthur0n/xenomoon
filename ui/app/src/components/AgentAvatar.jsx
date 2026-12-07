// An agent's avatar: `span.agent-avatar` with the agent's initial, painted by the old page's `paint`
// (data-agent + --agent-color, agents.js:125) exactly as chat.js:49 does. The ref callback changes
// only with `agent`; painting is idempotent, so StrictMode's extra attach is harmless.
import { useCallback } from "react";
import { agentInitial, paint } from "../../../client/features/agents/agents.js";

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
