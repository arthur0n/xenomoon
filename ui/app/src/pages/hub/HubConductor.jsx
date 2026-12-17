// The hub's agent panel, "Conductor": a placeholder that keeps its space beside the list until the
// hub agent exists. It shows only true things: how many projects are on (in reach) and that it is not
// connected yet; its input is disabled. ConductorPart puts it in its own PartGuard.
import { useId } from "react";
import { PartGuard } from "../../components/PartGuard.jsx";

/** @param {{ reach: number }} props */
export default function HubConductor({ reach }) {
  const id = useId();
  return (
    <aside className="hub-side conductor" aria-labelledby={`${id}-title`}>
      <div className="conductor-head">
        <div>
          <h2 id={`${id}-title`} className="conductor-title">
            Conductor
          </h2>
          <p className="conductor-sub">Talks to your other agents for you</p>
        </div>
        <span className="conductor-reach mono">
          {`${reach} ${reach === 1 ? "project" : "projects"} in reach`}
        </span>
      </div>
      <div className="conductor-body">
        <p className="conductor-empty">Not connected yet. This space is kept for the hub agent.</p>
      </div>
      <div className="conductor-foot">
        <label className="visually-hidden" htmlFor={`${id}-input`}>
          Message the conductor (not available yet)
        </label>
        <input
          id={`${id}-input`}
          className="conductor-input"
          type="text"
          disabled
          placeholder="Not available yet"
        />
      </div>
    </aside>
  );
}

/** The panel inside its own guard, as App.jsx places it. @param {{ reach: number }} props */
export function ConductorPart({ reach }) {
  return (
    <PartGuard part="conductor panel" as="aside" className="hub-side">
      <HubConductor reach={reach} />
    </PartGuard>
  );
}
