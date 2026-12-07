// The chip naming the agent that raised a card: `span.card-agent` with the agent's label, painted by
// `paint` (core/agents.js); nothing for no agent or
// "main". The ref callback changes only with `agent`; painting is idempotent under StrictMode.
import { useCallback } from "react";
import { agentLabel, paint } from "../core/agents.js";

/** @param {{ agent?: string }} props */
export default function AgentChip({ agent }) {
  const ref = useCallback(
    /** @param {HTMLSpanElement | null} node */ (node) => {
      if (node && agent) paint(node, agent);
    },
    [agent],
  );
  if (!agent || agent === "main") return null;
  return (
    <span className="card-agent" ref={ref}>
      {agentLabel(agent)}
    </span>
  );
}
