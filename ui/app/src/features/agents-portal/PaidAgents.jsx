// The side panel's "Paid agents" strip, `section#paid-agents` of ui/index.html:159-167, as
// ui/client/features/agents-portal/paid-agents.js paints it. Hidden until the first usable
// catalog (agents-data.js; main.jsx runs the poll); rows and badge from agents-view.js
// `paidStrip`. A click anywhere on the section opens the Settings window.
import { useMemo } from "react";
import { modals } from "../../core/modals.js";
import { useAgentCatalog } from "./agents-data.js";
import { paidStrip } from "./agents-view.js";

export default function PaidAgents() {
  const catalog = useAgentCatalog();
  const strip = useMemo(() => (catalog ? paidStrip(catalog) : null), [catalog]);
  return (
    <section
      className="rail-section rail-paid"
      id="paid-agents"
      style={strip ? undefined : { display: "none" }}
      onClick={() => {
        modals.open("settings");
      }}
    >
      <div className="side-head">
        <span className="side-label">Paid agents</span>
        <span className="badge" id="paid-agents-badge">
          {strip?.badge}
        </span>
      </div>
      <div className="rail-body">
        <div id="paid-agents-list">
          {strip?.rows.map((r) => (
            <div key={r.id} className={r.className} title={r.title}>
              <span className={r.dotClass} />
              <span className="paid-agent-name">{r.label}</span>
              <span className="paid-agent-state">{r.state}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
