// The recent (resumable) sessions under the live strip (#313): a small "Recent" heading, then
// `div#recent-sessions`, rows of equal height that show 3 at once and scroll for the rest. Each row:
// its name (up to 2 lines; recent-view.js), its time in grey. A click resumes it (?resume=<id>),
// the × deletes it after a second click within 2 s. Data: sessions-data.js.
import { useEffect, useRef, useState } from "react";
import { sessions, useRecentSessions } from "./sessions-data.js";
import { rowName, whenText } from "./recent-view.js";

/** @typedef {import("../../../../lib/types.js").RecentSession} RecentSession */

const CONFIRM_MS = 2000; // the revert delay of "del?"

/** @param {{ session: RecentSession }} props */
function SessionCard({ session }) {
  const [loading, setLoading] = useState(false);
  const [confirm, setConfirm] = useState(false);
  /** @type {import("react").MutableRefObject<ReturnType<typeof setTimeout> | null>} */
  const timer = useRef(null);
  const clearTimer = () => {
    if (timer.current != null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clearTimer, []);

  const resume = () => {
    setLoading(true);
    location.href = `${location.pathname}?resume=${encodeURIComponent(session.id)}`;
  };

  /** @param {import("react").MouseEvent} e */
  const del = (e) => {
    e.stopPropagation();
    if (confirm) {
      clearTimer();
      setConfirm(false); // a surviving row starts as "×"
      void sessions.remove(session.id);
      return;
    }
    setConfirm(true);
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      setConfirm(false);
    }, CONFIRM_MS);
  };

  const name = rowName(session);
  return (
    <div
      className={`session-card recent-row${loading ? " loading" : ""}`}
      title="Resume this session"
      onClick={resume}
    >
      <span className="name">
        <span className={`name-text${session.title ? "" : " unnamed"}`} title={name}>
          {name}
        </span>
        <button
          className={`session-del-btn${confirm ? " confirm" : ""}`}
          title="Delete session"
          onClick={del}
        >
          {confirm ? "del?" : "×"}
        </button>
      </span>
      <span className="meta">{loading ? "resuming…" : whenText(session.when)}</span>
    </div>
  );
}

export default function RecentSessions() {
  const list = useRecentSessions();
  if (list.length === 0) return null;
  return (
    <div className="recent">
      <div className="recent-head">Recent</div>
      <div id="recent-sessions" className="recent-list">
        {list.map((s) => (
          <SessionCard key={s.id} session={s} />
        ))}
      </div>
    </div>
  );
}
