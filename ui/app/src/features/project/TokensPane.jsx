// The Tokens section of the Settings window (features/settings/SettingsModal.jsx). Loads /api/usage on mount, on "↺ refresh" and after each
// project reload (useProject's object changes); only the newest load of a mounted pane writes state.
import { useCallback, useEffect, useRef, useState } from "react";
import { LoadError } from "../../components/LoadError.jsx";
import { useProject } from "../../core/project-info.js";
import { usage } from "./usage-data.js";
import { tokensRows, sessionRows, TOKENS_NOTE } from "./tokens-view.js";

/** @typedef {import("./tokens-view.js").Usage} Usage */
/** @typedef {{ kind: "loading" } | { kind: "failed" } | { kind: "ready", data: Usage }} View */

/** One shared value, so setting "loading" while already loading does not re-render. @type {View} */
const LOADING = { kind: "loading" };

/** @param {{ data: Usage, onRefresh: () => void }} props */
function TokensTab({ data, onRefresh }) {
  const sessions = sessionRows(data.topSessions);
  return (
    <div className="tokens-tab">
      <button className="tokens-refresh" onClick={onRefresh}>
        ↺ refresh
      </button>
      {tokensRows(data).map((r, i) =>
        r.kind === "divider" ? (
          <hr key={i} className="tokens-divider" />
        ) : r.kind === "head" ? (
          <div key={i} className="tokens-section-head">
            {r.text}
          </div>
        ) : (
          <div key={i} className={"tokens-kv" + (r.hit ? " tokens-hit" : "")}>
            <span className="tokens-kv-key">{r.key}</span>
            <span className="tokens-kv-val">{r.value}</span>
          </div>
        ),
      )}
      {sessions.length > 0 && (
        <>
          <hr className="tokens-divider" />
          <div className="tokens-section-head">top sessions</div>
          {sessions.map((s, i) => (
            <div
              key={i}
              className={"tokens-session" + (s.current ? " tokens-session-current" : "")}
            >
              <span className="tokens-session-name">{s.label}</span>
              <span className="tokens-session-meta">{s.meta}</span>
              <span className="tokens-session-breakdown">{s.breakdown}</span>
            </div>
          ))}
        </>
      )}
      <div className="tokens-note">{TOKENS_NOTE}</div>
    </div>
  );
}

export default function TokensPane() {
  const [view, setView] = useState(LOADING);
  const project = useProject(); // a new object after each successful /api/state reload
  const latest = useRef(0);

  // Shows "loading…" and starts a load; its answer is written only while it is still the newest.
  const fetchUsage = useCallback(() => {
    setView(LOADING);
    const id = ++latest.current;
    void usage.load().then((r) => {
      if (id !== latest.current) return;
      setView(r.ok ? { kind: "ready", data: r.data } : { kind: "failed" });
    });
  }, []);

  // Runs on mount and again when the project reloads (the tokens follow the project).
  useEffect(() => {
    fetchUsage();
    return () => {
      latest.current++; // unmounted or superseded: every pending answer is now stale
    };
  }, [fetchUsage, project]);

  if (view.kind === "loading") return <div className="tree-empty">loading…</div>;
  if (view.kind === "failed")
    return (
      <div className="tree-empty">
        <LoadError message="failed to load" onRetry={fetchUsage} />
      </div>
    );
  return <TokensTab data={view.data} onRefresh={fetchUsage} />;
}
