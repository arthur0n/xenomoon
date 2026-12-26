// The sessions of one hub row, under the row, drawn only when the row has two or more (with one,
// the row's own Open opens it, so a line would repeat the row): per session its state label, its
// text on one line (full text in `title`), Open (its own tab, openProject) and Stop
// (api.stopSession). Every request goes through the row's `run`, so a refusal shows on the row.
// ProjectRow reads the sessions (sessionsOf) and puts this list in its own PartGuard.

import { openProject } from "./open-project.js";
import RowButton from "./RowButton.jsx";
import { plainText } from "./plain-text.js";
import { useState } from "react";

/** @typedef {ReturnType<typeof import("./hub-api.js").makeHubApi>} HubApi */
/** @typedef {import("./hub-api.js").RowResult} RowResult */
/** @typedef {import("./rows.js").HubViewRow} HubViewRow */
/** @typedef {import("./rows.js").SessionItem} SessionItem */
/** @typedef {import("./row-ops.js").Busy} Busy */

/** The longest session text an aria-label repeats. */
const SHORT = 40;

/** How a button's label names a session: its position, its label and the start of its text.
 * @param {SessionItem} s @param {number} i */
function sessionName(s, i) {
  const short = s.text.length > SHORT ? `${s.text.slice(0, SHORT)}…` : s.text;
  return `session ${i + 1} (${s.label}${short ? `: ${short}` : ""})`;
}

/**
 * @param {{
 *   row: HubViewRow,
 *   sessions: SessionItem[],
 *   api: HubApi,
 *   busy: Busy | null,
 *   stale: boolean,
 *   run: (id: string, kind: Busy, call: () => Promise<RowResult>) => boolean,
 * }} props */
export default function SessionList({ row, sessions, api, busy, stale, run }) {
  /** The data-control of the session button pressed last: only it shows the busy text. */
  const [pressed, setPressed] = useState("");
  if (sessions.length < 2) return null;

  /** @param {Busy} kind @param {string} control @param {() => Promise<RowResult>} call
   * @param {string} what the action's object, for the aria-label
   * @param {string} variant @param {import("./icons.jsx").IconName} [icon] */
  const button = (kind, control, call, what, variant, icon) => (
    <RowButton
      kind={kind}
      control={control}
      call={call}
      variant={variant}
      rowId={row.id}
      busy={busy}
      stale={stale}
      run={run}
      label={(text) => `${text} ${what} of ${row.name}`}
      pressed={pressed === control}
      onPress={() => {
        setPressed(control);
      }}
      icon={icon}
    />
  );

  return (
    <ul className="sessions" aria-label={`Sessions of ${row.name}`}>
      {sessions.map((s, i) => (
        <li key={s.key} className="session" data-state={s.state}>
          <span className="session-state">{s.label}</span>
          <span className="session-text" title={s.text || undefined}>
            {s.issues ? `${s.issues}${s.text ? " · " : ""}` : ""}
            {plainText(s.text)}
          </span>
          <span className="session-actions">
            {button(
              "session-stop",
              `session-stop:${s.key}`,
              () => api.stopSession(row.id, s.key),
              sessionName(s, i),
              "btn-icon btn-icon-small",
              "stop",
            )}
            {button(
              "session-open",
              `session-open:${s.key}`,
              () => Promise.resolve(openProject({ name: s.tabName, address: s.address })),
              sessionName(s, i),
              "btn-quiet btn-small",
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}
