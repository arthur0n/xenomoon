// The recent (resumable) sessions under the live strip, `div#recent-sessions` of ui/index.html:140,
// one card each as ui/client/features/sessions/sessions.js: a click resumes it (?resume=<id>),
// the × deletes it after a second click within 2 s. Data: sessions-data.js.
import { useEffect, useRef, useState } from "react";
import { sessions, useRecentSessions } from "./sessions-data.js";

/** @typedef {import("../../../../lib/types.js").RecentSession} RecentSession */

const CONFIRM_MS = 2000; // the old page's revert delay of "del?"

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
      setConfirm(false); // the old page rebuilt the card on reload; a surviving row starts as "×"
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

  return (
    <div
      className={`session-card${loading ? " loading" : ""}`}
      style={{ cursor: "pointer" }}
      title="Resume this session"
      onClick={resume}
    >
      <span className="name">
        {session.title}
        <button
          className={`session-del-btn${confirm ? " confirm" : ""}`}
          title="Delete session"
          onClick={del}
        >
          {confirm ? "del?" : "×"}
        </button>
      </span>
      <span className="meta">{loading ? "resuming…" : session.when.replace("T", " · ")}</span>
    </div>
  );
}

export default function RecentSessions() {
  const list = useRecentSessions();
  return (
    <div id="recent-sessions">
      {list.map((s) => (
        <SessionCard key={s.id} session={s} />
      ))}
    </div>
  );
}
