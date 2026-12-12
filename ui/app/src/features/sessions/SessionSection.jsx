// The Session section on top of the side panel, `section.rail-session`:
// "compact" and "+ new", the live strip (dot, model,
// status line, context meter, plan usage) and the recent sessions. Rules: status-view.js.
import { useState } from "react";
import { useStore } from "../../core/store.js";
import { contextMeter, nextMeta, planUsage, sessionModelText } from "./status-view.js";
import RecentSessions from "./RecentSessions.jsx";

/** The status line once the session is over for this page (`session_closed`, #156), per reason. */
const CLOSED_LINES = {
  stopped: "This session was stopped.",
  replaced: "This session is open in another tab.",
  gone: "This session has ended.",
};

/** @param {{ send: (msg: object) => void }} props */
export default function SessionSection({ send }) {
  const session = useStore((s) => s.session);
  const rateLimit = useStore((s) => s.rateLimit);
  const open = useStore((s) => s.connection.open);

  // An empty status keeps the previous line: adjust the held text during render, guarded.
  const [meta, setMeta] = useState("");
  const next = nextMeta(meta, session.status);
  if (next !== meta) setMeta(next);

  const line = session.closed ? CLOSED_LINES[session.closed] : next;
  const ctx = contextMeter(session);
  const plan = planUsage(rateLimit);

  return (
    <section className="rail-section rail-session">
      <div className="side-head">
        <span className="side-label">Session</span>
        <span className="side-head-actions">
          <button
            className="icon-btn"
            id="compact-session"
            title="Trim the transcript, keep the session, skills and task board"
            onClick={() => {
              send({ type: "compact" });
            }}
          >
            compact
          </button>
          <button
            className="icon-btn"
            id="new-session"
            onClick={() => {
              location.href = location.pathname;
            }}
          >
            + new
          </button>
        </span>
      </div>
      <div className="session-scroll">
        <div className="session-strip" id="session-card">
          <div className="session-strip-row">
            <span className={`dot idle${open ? " pulse" : ""}`} id="session-dot"></span>
            <span className="session-strip-model mono" id="session-model">
              {sessionModelText(session)}
            </span>
            <span className="session-strip-meta" id="session-meta">
              {line}
            </span>
          </div>
          <div className="ctx-meter" id="ctx-meter" title="Context window used this session">
            <div className={ctx.barClass} id="ctx-bar" style={{ width: ctx.width }}></div>
          </div>
          <div className="session-strip-foot">
            <span className={ctx.labelClass} id="ctx-label">
              {ctx.label}
            </span>
            <span
              className={plan.className}
              id="plan-label"
              title="Your claude.ai plan usage (the binding rate-limit window)"
            >
              {plan.text}
            </span>
          </div>
        </div>
        <RecentSessions />
      </div>
    </section>
  );
}
