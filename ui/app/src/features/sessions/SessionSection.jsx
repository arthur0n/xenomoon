// The Session section on top of the side panel, `section.rail-session`:
// "compact" and "+ new", the live strip (dot, model,
// status line, context meter, plan usage) and the recent sessions in their own guard. Rules: status-view.js.
import { useState } from "react";
import { appStore, useStore } from "../../core/store.js";
import { contextMeter, nextMeta, planUsage, sessionModelText } from "./status-view.js";
import RecentSessions from "./RecentSessions.jsx";
import { PartGuard } from "../../components/PartGuard.jsx";

/** The status line once the session is over for this page (`session_closed`, #156), per reason. */
const CLOSED_LINES = {
  stopped: "This session was stopped.",
  replaced: "This session is open in another tab.",
  gone: "This session has ended.",
};

/** Shown when the browser blocks the tab "+ new" opens (#192). */
const BLOCKED_LINE =
  "The browser blocked the new tab. Allow pop-ups for this page, then press + new again.";

/** @param {{ send: (msg: object) => void }} props */
export default function SessionSection({ send }) {
  const session = useStore((s) => s.session);
  const rateLimit = useStore((s) => s.rateLimit);
  const open = useStore((s) => s.connection.open);

  // An empty status keeps the previous line: adjust the held text during render, guarded.
  const [meta, setMeta] = useState("");
  const [blocked, setBlocked] = useState(false);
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
          {session.compactHint && (
            <span className="compact-hint" id="compact-hint">
              good moment to
            </span>
          )}
          <button
            className="icon-btn"
            id="compact-session"
            title="Trim the transcript, keep the session, skills and task board"
            onClick={() => {
              send({ type: "compact" });
              // the hint goes at once; the hub hides it too when the compact turn starts (#243)
              appStore.update((s) => ({ ...s, session: { ...s.session, compactHint: false } }));
            }}
          >
            compact
          </button>
          <button
            className="icon-btn"
            id="new-session"
            title="Start a new session in a new tab; this tab keeps its session"
            onClick={() => {
              // A new tab on the bare path starts a fresh session (#192); this tab keeps its own.
              setBlocked(window.open(location.pathname, "_blank") === null);
            }}
          >
            + new
          </button>
        </span>
      </div>
      {blocked && (
        <div className="session-strip-meta" id="new-tab-blocked" role="status">
          {BLOCKED_LINE}
        </div>
      )}
      <div className="session-live">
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
      </div>
      {/* The live strip stays on top; the recent list is its own part with its own scroll (#313). */}
      <PartGuard part="recent sessions list">
        <RecentSessions />
      </PartGuard>
    </section>
  );
}
