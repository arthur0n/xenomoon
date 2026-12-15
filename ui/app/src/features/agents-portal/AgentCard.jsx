// One external agent's card in the Settings window, element by element as portal.js renderCard
// (flat siblings in #agents-portal-list, closed by hr.settings-divider). The draft lives in the
// window; status and output live here. Test runs once on mount; a status or output arriving after
// the window closed is dropped (`alive`), and so is one from an operation a newer one superseded
// (makeOpGate). Request flows: card-flow.js.
import { useEffect, useRef, useState } from "react";
import { agents } from "./agents-data.js";
import { agentRequests } from "./agents-requests.js";
import { cardHead, fieldView, installView, showRoles } from "./agents-view.js";
import { AUTH_BUTTON_LABEL, makeOpGate, runAuth, runSetup, runTest } from "./card-flow.js";

/** @typedef {import("../../../../lib/types.js").AgentPublicDescriptor} AgentDescriptor */
/** @typedef {import("./agents-view.js").AgentDraft} AgentDraft */
/** @typedef {import("./card-flow.js").CardStatus} CardStatus */

/** The collapsible first-time install block (empty when the agent has none). @param {{ d: AgentDescriptor }} props */
function Install({ d }) {
  const v = installView(d);
  if (!v) return <details className="settings-install" />;
  return (
    <details className="settings-install">
      <summary>{v.summary}</summary>
      <p className="modal-sub muted">{v.intro}</p>
      <pre className="settings-code">{v.code}</pre>
      <p className="modal-sub muted">{v.after}</p>
    </details>
  );
}

/** One field row: label, input or select (+ the custom model input), note.
 * @param {{ d: AgentDescriptor, field: import("../../../../lib/types.js").AgentField,
 *   draft: AgentDraft, onDraft: (next: AgentDraft) => void }} props */
function Field({ d, field, draft, onDraft }) {
  const v = fieldView(d, field, draft);
  const note = v.note ? <p className="modal-sub muted">{v.note}</p> : null;
  if (v.kind === "select") {
    return (
      <>
        <label className="form-label">{v.label}</label>
        <select
          className="form-input"
          value={draft.model.choice}
          onChange={(e) => {
            onDraft({ ...draft, model: { ...draft.model, choice: e.target.value } });
          }}
        >
          {v.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.text}
            </option>
          ))}
        </select>
        <input
          className="form-input"
          placeholder={v.placeholder}
          style={v.showCustom ? undefined : { display: "none" }}
          value={draft.model.custom}
          onChange={(e) => {
            onDraft({ ...draft, model: { ...draft.model, custom: e.target.value } });
          }}
        />
        {note}
      </>
    );
  }
  const password = v.kind === "password";
  return (
    <>
      <label className="form-label">{v.label}</label>
      <input
        className="form-input"
        type={password ? "password" : undefined}
        autoComplete={password ? "off" : undefined}
        placeholder={v.placeholder}
        value={draft.fields[v.key] ?? ""}
        onChange={(e) => {
          onDraft({ ...draft, fields: { ...draft.fields, [v.key]: e.target.value } });
        }}
      />
      {note}
    </>
  );
}

/** The roles row (only for more than one role). @param {{ d: AgentDescriptor, draft: AgentDraft,
 *   onDraft: (next: AgentDraft) => void }} props */
function Roles({ d, draft, onDraft }) {
  if (!showRoles(d)) return null;
  return (
    <div className="form-label">
      {"Roles: "}
      {d.roles.map((role) => (
        <label className="settings-toggle" key={role}>
          <input
            type="checkbox"
            checked={draft.roles[role] === true}
            onChange={(e) => {
              onDraft({ ...draft, roles: { ...draft.roles, [role]: e.target.checked } });
            }}
          />
          {` ${role}`}
        </label>
      ))}
    </div>
  );
}

/**
 * @param {{ d: AgentDescriptor, draft: AgentDraft, onDraft: (next: AgentDraft) => void,
 *   onRefreshed: (fresh: AgentDescriptor) => void, clearError: () => void,
 *   alive: { current: boolean } }} props
 */
export default function AgentCard({ d, draft, onDraft, onRefreshed, clearError, alive }) {
  const [status, setStatus] = useState(/** @type {CardStatus} */ ({ tone: "", text: "" }));
  const [output, setOutput] = useState("");
  const tested = useRef(false);
  const gate = useRef(makeOpGate()); // only the newest operation writes status/output/fields
  /** @type {import("./card-flow.js").FlowDeps} */
  const base = {
    requests: agentRequests,
    loadCatalog: agents.load,
    onStatus: (s) => {
      if (alive.current) setStatus(s);
    },
    onOutput: (t) => {
      if (alive.current) setOutput(t);
    },
    onRefreshed: (fresh) => {
      if (alive.current) onRefreshed(fresh);
    },
  };
  const test = () => {
    clearError();
    void runTest(gate.current.begin(base), d, draft);
  };
  // The detect step: probe once per open (the ref survives StrictMode's second effect run).
  useEffect(() => {
    if (tested.current) return;
    tested.current = true;
    test(); // with the first draft, once per mount
  }, []);
  const head = cardHead(d);
  return (
    <>
      <p className="modal-sub">
        <strong>{head.label}</strong>
        {head.blurb}
        {head.docHref ? (
          <a href={head.docHref} target="_blank" rel="noreferrer">
            Learn more
          </a>
        ) : null}
      </p>
      <Install d={d} />
      <label className="form-label settings-toggle">
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(e) => {
            onDraft({ ...draft, enabled: e.target.checked });
          }}
        />
        {` Enable ${d.label}`}
      </label>
      {d.fields.map((f) => (
        <Field key={f.key} d={d} field={f} draft={draft} onDraft={onDraft} />
      ))}
      <Roles d={d} draft={draft} onDraft={onDraft} />
      <div className={`settings-status ${status.tone}`.trim()}>{status.text}</div>
      <details className="settings-install" style={output ? undefined : { display: "none" }}>
        <summary>Setup output ▾</summary>
        <pre className="settings-code">{output}</pre>
      </details>
      <div className="modal-actions" style={{ justifyContent: "flex-start" }}>
        <button className="btn ghost" type="button" onClick={test}>
          {`Test ${d.label}`}
        </button>
        {d.hasSetup ? (
          <button
            className="btn ghost"
            type="button"
            onClick={() => {
              clearError();
              void runSetup(gate.current.begin(base), d);
            }}
          >
            {`Set up ${d.label}`}
          </button>
        ) : null}
        {d.hasAuth ? (
          <button
            className="btn ghost"
            type="button"
            onClick={() => {
              clearError();
              void runAuth(gate.current.begin(base), d);
            }}
          >
            {AUTH_BUTTON_LABEL}
          </button>
        ) : null}
      </div>
      <hr className="settings-divider" />
    </>
  );
}
