// The Settings (⚙) window (#settings-modal) with Save and "Apply &
// restart": opens at once and loads the catalog fresh;
// one AgentCard per agent, every card's draft kept here by agent id so Save can read them.
import { useEffect, useRef, useState } from "react";
import { LoadError } from "../../components/LoadError.jsx";
import { Modal } from "../../components/Modal.jsx";
import { modals } from "../../core/modals.js";
import AgentCard from "./AgentCard.jsx";
import { agents } from "./agents-data.js";
import { agentRequests } from "./agents-requests.js";
import { agentSettings, initialDraft, refreshCardFields } from "./agents-view.js";
import { restartPlan, saveError } from "./card-flow.js";

/** @typedef {import("../../../../lib/types.js").AgentPublicDescriptor} AgentDescriptor */
/** @typedef {import("./agents-view.js").AgentDraft} AgentDraft */

const RESTART_TITLE =
  "Save-independent: restarts the UI server (sessions reconnect). Only needed for a domain/project switch — config and prompt edits apply per-session without it.";
const RELOAD_AFTER_MS = 3500; // restart takes ~2-4 s
const LOAD_FAILED = "Couldn't load settings — is the server up to date?";
const NO_AGENTS = "No external agents on this server.";

const close = () => {
  modals.close("settings");
};

/** The window's content; mounts on each open. */
function SettingsWindow() {
  const [descs, setDescs] = useState(/** @type {AgentDescriptor[]} */ ([]));
  const [drafts, setDrafts] = useState(/** @type {Record<string, AgentDraft>} */ ({}));
  const [error, setError] = useState("");
  const [restarting, setRestarting] = useState(false);
  const [load, setLoad] = useState(/** @type {"loading" | "failed" | "ready"} */ ("loading"));
  const [retrying, setRetrying] = useState(false);
  const alive = useRef(false);
  const loaded = useRef(false);
  const loadingRef = useRef(false); // one load at a time: "Try again" while one runs sends nothing

  const loadCatalog = () => {
    if (loadingRef.current) return;
    loadingRef.current = true;
    setRetrying(true);
    void agents.load().then((catalog) => {
      loadingRef.current = false;
      if (!alive.current) return;
      setRetrying(false);
      if (!catalog) {
        setLoad("failed");
        return;
      }
      setDescs(catalog);
      setDrafts(Object.fromEntries(catalog.map((d) => [d.id, initialDraft(d)])));
      setLoad("ready");
    });
  };

  useEffect(() => {
    alive.current = true;
    if (!loaded.current) {
      loaded.current = true; // one load per open, also under StrictMode's second run
      loadCatalog();
    }
    return () => {
      alive.current = false;
    };
  }, []);

  /** @param {AgentDescriptor} fresh */
  const onRefreshed = (fresh) => {
    setDescs((ds) => ds.map((d) => (d.id === fresh.id ? fresh : d)));
    setDrafts((dr) => {
      const draft = dr[fresh.id];
      return draft ? { ...dr, [fresh.id]: refreshCardFields(fresh, draft) } : dr;
    });
  };
  const clearError = () => {
    setError("");
  };
  const save = async () => {
    setError("");
    const err = saveError(await agentRequests.save(agentSettings(descs, drafts)));
    // A saved change reloads the shared catalog even when the window closed meanwhile (enable/
    // disable just changed: repaint the strip); `alive` guards only this window's state.
    if (err === null) void agents.load();
    if (!alive.current) return;
    if (err !== null) {
      setError(err);
      return;
    }
    close();
  };
  const restart = async () => {
    setRestarting(true);
    setError("");
    // The save follows Save's rule (an error or a failed save request: show it, no restart); a
    // failed RESTART request is expected (the server goes down mid-answer) and ignored.
    const plan = restartPlan(await agentRequests.save(agentSettings(descs, drafts)));
    if (plan.kind === "error") {
      if (!alive.current) return;
      setError(plan.text);
      setRestarting(false);
      return;
    }
    void agents.load();
    await agentRequests.restart();
    setTimeout(() => {
      window.location.reload();
    }, RELOAD_AFTER_MS);
  };

  return (
    <>
      <p className="modal-sub muted">
        <strong>External agents</strong> — optional coworkers the Hive can call (each with its own
        account/billing, none covered by your Anthropic plan). Connect, test and enable them below;
        cards come from the server&apos;s agent registry.
      </p>
      <div id="agents-portal-list">
        {load === "loading" && <span className="muted">Loading…</span>}
        {load === "failed" && (
          <LoadError message={LOAD_FAILED} busy={retrying} onRetry={loadCatalog} />
        )}
        {load === "ready" && descs.length === 0 && <span className="muted">{NO_AGENTS}</span>}
        {descs.map((d) => {
          const draft = drafts[d.id];
          if (!draft) return null;
          return (
            <AgentCard
              key={d.id}
              d={d}
              draft={draft}
              onDraft={(next) => {
                setDrafts((dr) => ({ ...dr, [d.id]: next }));
              }}
              onRefreshed={onRefreshed}
              clearError={clearError}
              alive={alive}
            />
          );
        })}
      </div>
      <div className="modal-error" id="settings-error">
        {error}
      </div>
      <div className="modal-actions">
        <button
          className="btn ghost"
          id="settings-restart"
          title={RESTART_TITLE}
          disabled={restarting}
          onClick={() => {
            void restart();
          }}
        >
          {restarting ? "Restarting…" : "Apply & restart"}
        </button>
        <button className="btn ghost" id="settings-cancel" onClick={close}>
          Cancel
        </button>
        <button
          className="btn primary"
          id="settings-save"
          onClick={() => {
            void save();
          }}
        >
          Save
        </button>
      </div>
    </>
  );
}

/** The window's frame: around its content, and around its guard's message after a crash.
 * @param {import("react").ReactNode} m */
export const settingsFrame = (m) => (
  <Modal name="settings" id="settings-modal" head="Settings">
    {m}
  </Modal>
);

/** The window frame; the ⚙ button opens it. */
export default function SettingsModal() {
  return settingsFrame(<SettingsWindow />);
}
