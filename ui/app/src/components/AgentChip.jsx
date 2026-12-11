// The chip naming the agent that raised a card: `span.card-agent` with the agent's label, painted by
// `paint` (core/agents.js), "main" included (its label is the Hive's); nothing for no agent. The ref callback changes only with `agent`; painting is idempotent under StrictMode.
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
  if (!agent) return null;
  return (
    <span className="card-agent" ref={ref}>
      {agentLabel(agent)}
    </span>
  );
}
