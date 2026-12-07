// The Autonomous Mode pill and its goal window, with the ids and classes of ui/index.html:42-51 and
// 468-488, behaving as ui/client/features/autonomous/autonomous.js (Modal portals the window to body).
// Unlike the old page, the state
// line, disabled flag, Stop and the Start label follow the live store while open; the typed goal stays.
import { useState } from "react";
import { Modal } from "../../components/Modal.jsx";
import { modals } from "../../core/modals.js";
import { useStore } from "../../core/store.js";
import {
  autonomousBadge,
  autonomousStart,
  autonomousStop,
  autonomousWindow,
} from "./pills-view.js";

/** The window's content: mounts on each open, so the goal and error start from that moment.
 * @param {{ send: (msg: object) => void }} props */
function AutonomousWindow({ send }) {
  const a = useStore((s) => s.autonomousMode);
  const w = autonomousWindow(a);
  const [goal, setGoal] = useState(() => a.goal);
  const [focusOnOpen] = useState(() => !a.active);
  const [error, setError] = useState("");
  const close = () => {
    modals.close("autonomous");
  };
  const start = () => {
    const r = autonomousStart(goal);
    if ("error" in r) {
      setError(r.error);
      return;
    }
    send(r.message);
    close();
  };
  const stop = () => {
    send(autonomousStop());
    close();
  };
  return (
    <>
      <p className="modal-sub">
        Give the hive a standing <strong>Main Goal</strong>. The orchestrator evaluates it, breaks
        it into board tasks, and re-checks progress on a recurring <strong>5-minute</strong> loop —
        dispatching the next slice each cycle and asking only when it&apos;s blocked. The header
        flag stays lit while it runs.
      </p>
      <div className={w.stateClass} id="autonomous-state">
        {w.stateText}
      </div>
      <label className="form-label" htmlFor="autonomous-goal">
        Main Goal
      </label>
      <textarea
        className="form-input"
        id="autonomous-goal"
        rows={3}
        placeholder="e.g. Add a pause menu with resume / settings / quit"
        value={goal}
        disabled={w.goalDisabled}
        autoFocus={focusOnOpen}
        onChange={(e) => {
          setGoal(e.target.value);
        }}
      />
      <div className="modal-error" id="autonomous-error">
        {error}
      </div>
      <div className="modal-actions">
        <button className="btn ghost" id="autonomous-cancel" onClick={close}>
          Cancel
        </button>
        <button
          className="btn ghost"
          id="autonomous-stop"
          style={w.showStop ? undefined : { display: "none" }}
          onClick={stop}
        >
          Stop
        </button>
        <button className="btn primary" id="autonomous-start" onClick={start}>
          {w.startLabel}
        </button>
      </div>
    </>
  );
}

/** @param {{ send: (msg: object) => void }} props */
export default function AutonomousPill({ send }) {
  const a = useStore((s) => s.autonomousMode);
  const b = autonomousBadge(a);
  return (
    <>
      <button
        className={b.on ? "auto-pill on" : "auto-pill"}
        id="autonomous-btn"
        type="button"
        title={b.title}
        aria-label="Autonomous Mode"
        onClick={() => {
          modals.open("autonomous");
        }}
      >
        <span className="auto-dot" id="autonomous-dot" />
        <span id="autonomous-label">{b.label}</span>
      </button>
      <Modal name="autonomous" id="autonomous-modal" head="Autonomous Mode">
        <AutonomousWindow send={send} />
      </Modal>
    </>
  );
}
