// The Orchestrator section of the Settings window (./SettingsModal.jsx, #210): the owner picks the
// orchestrator model (opus, sonnet or haiku, each the newest of its kind). Loads GET
// /api/orchestrator-model on mount; a pick is saved at once by POST. An answer { model } shows as
// saved; an answer { error }, or none, shows the error and the picker goes back to the last saved
// value. The server reads the setting at start, so a pick is used from the next start.
import { useCallback, useEffect, useRef, useState } from "react";
import { LoadError } from "../../components/LoadError.jsx";
import { pageFetch, postJSON, request } from "../../core/request.js";

const ROUTE = "/api/orchestrator-model";
/** The error shown when a save gets no answer, or one without its own error text. */
export const SAVE_FAILED = "Could not save the setting";
export const ORCHESTRATOR_NOTE = "Used from the next start of this project.";

/** @typedef {{ model: string, choices: string[] }} Setting */
/** @typedef {{ kind: "loading" } | { kind: "failed" } | { kind: "ready", choices: string[] }} View */
/** @typedef {{ kind: "none" } | { kind: "saved" } | { kind: "error", text: string }} Status */

/** @type {View} */
const LOADING = { kind: "loading" };
/** @type {Status} */
const NO_STATUS = { kind: "none" };

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isObject = (v) => typeof v === "object" && v !== null;

/** The saved setting, or null when the load got no good answer. @returns {Promise<Setting | null>} */
async function loadSetting() {
  const answer = await request(pageFetch, ROUTE);
  if (!answer?.ok) return null;
  const body = await answer.read();
  return body.ok && isObject(body.data) ? /** @type {Setting} */ (body.data) : null;
}

/** Save `model`: the saved model, or the error to show. @param {string} model
 * @returns {Promise<{ model: string } | { error: string }>} */
async function saveSetting(model) {
  const r = await postJSON(pageFetch, ROUTE, { model });
  const data = r.ok && isObject(r.data) ? r.data : {};
  if (typeof data.model === "string") return { model: data.model };
  return { error: typeof data.error === "string" && data.error ? data.error : SAVE_FAILED };
}

export default function OrchestratorSection() {
  const [view, setView] = useState(LOADING);
  const [picked, setPicked] = useState("");
  const [status, setStatus] = useState(NO_STATUS);
  const saved = useRef("");
  const latest = useRef(0);

  const fetchSetting = useCallback(() => {
    setView(LOADING);
    const id = ++latest.current;
    void loadSetting().then((s) => {
      if (id !== latest.current) return;
      if (!s) {
        setView({ kind: "failed" });
        return;
      }
      saved.current = s.model;
      setPicked(s.model);
      setView({ kind: "ready", choices: s.choices });
    });
  }, []);

  useEffect(() => {
    fetchSetting();
    return () => {
      latest.current++; // unmounted or superseded: every pending load answer is now stale
    };
  }, [fetchSetting]);

  /** @param {string} model */
  const pick = (model) => {
    setPicked(model);
    setStatus(NO_STATUS);
    void saveSetting(model).then((r) => {
      if ("model" in r) {
        saved.current = r.model;
        setPicked(r.model);
        setStatus({ kind: "saved" });
      } else {
        setPicked(saved.current);
        setStatus({ kind: "error", text: r.error });
      }
    });
  };

  if (view.kind === "loading") return <div className="tree-empty">loading…</div>;
  if (view.kind === "failed")
    return (
      <div className="tree-empty">
        <LoadError message="failed to load" onRetry={fetchSetting} />
      </div>
    );
  return (
    <div className="orchestrator-section">
      <label className="form-label" htmlFor="orchestrator-model">
        Orchestrator model
      </label>
      <select
        id="orchestrator-model"
        className="form-input"
        value={picked}
        onChange={(e) => {
          pick(e.target.value);
        }}
      >
        {view.choices.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
      <div className="muted">{ORCHESTRATOR_NOTE}</div>
      <div
        id="orchestrator-status"
        className={`settings-status ${status.kind === "error" ? "bad" : "ok"}`}
        role="status"
      >
        {status.kind === "saved" ? "Saved." : status.kind === "error" ? status.text : ""}
      </div>
    </div>
  );
}
