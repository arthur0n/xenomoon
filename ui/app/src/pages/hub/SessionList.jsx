// The sessions of one hub row, under its main text: per session its state label, its text on one
// line (full text in `title`), Open (its own tab, openProject) and Stop (api.stopSession), and one
// "New session" button that opens the project page in a tab new for every click. Every request
// goes through the row's `run`, so a refusal shows on the row; nothing renders while the row has
// neither sessions nor an address. ProjectRow puts it in its own PartGuard.

import { openProject } from "./open-project.js";
import { newSessionTarget, sessionsOf } from "./rows.js";
import RowButton from "./RowButton.jsx";
import { useState } from "react";

/** @typedef {ReturnType<typeof import("./hub-api.js").makeHubApi>} HubApi */
/** @typedef {import("./hub-api.js").RowResult} RowResult */
/** @typedef {import("./rows.js").HubViewRow} HubViewRow */
/** @typedef {import("./rows.js").SessionItem} SessionItem */
/** @typedef {import("./row-ops.js").Busy} Busy */

/** The longest session text an aria-label repeats. */
const SHORT = 40;

let clicks = 0;
/** A token new for every click: the time and a counter, so two clicks in one millisecond differ. */
const newToken = () => `${Date.now().toString(36)}${(clicks++).toString(36)}`;

/** How a button's label names a session: its position, its label and the start of its text.
 * @param {SessionItem} s @param {number} i */
function sessionName(s, i) {
  const short = s.text.length > SHORT ? `${s.text.slice(0, SHORT)}…` : s.text;
  return `session ${i + 1} (${s.label}${short ? `: ${short}` : ""})`;
}

/**
 * @param {{
 *   row: HubViewRow,
 *   api: HubApi,
 *   busy: Busy | null,
 *   stale: boolean,
 *   run: (id: string, kind: Busy, call: () => Promise<RowResult>) => boolean,
 * }} props */
export default function SessionList({ row, api, busy, stale, run }) {
  /** The data-control of the session button pressed last: only it shows the busy text. */
  const [pressed, setPressed] = useState("");
  const sessions = sessionsOf(row);
  const canNew = newSessionTarget(row, "") !== null;
  if (sessions.length === 0 && !canNew) return null;

  /** @param {Busy} kind @param {string} control @param {() => Promise<RowResult>} call
   * @param {string} what the action and its object, for the aria-label */
  const button = (kind, control, call, what) => (
    <RowButton
      kind={kind}
      control={control}
      call={call}
      variant="btn-quiet btn-small"
      rowId={row.id}
      busy={busy}
      stale={stale}
      run={run}
      label={(text) => `${text}${what} of ${row.name}`}
      pressed={pressed === control}
      onPress={() => {
        setPressed(control);
      }}
    />
  );

  return (
    <div className="row-sessions">
      {sessions.length > 0 && (
        <ul className="sessions" aria-label={`Sessions of ${row.name}`}>
          {sessions.map((s, i) => (
            <li key={s.key} className="session" data-state={s.state}>
              <span className="session-state">{s.label}</span>
              <span className="session-text" title={s.text || undefined}>
                {s.text}
              </span>
              <span className="session-actions">
                {button(
                  "session-open",
                  `session-open:${s.key}`,
                  () => Promise.resolve(openProject({ name: s.tabName, address: s.address })),
                  ` ${sessionName(s, i)}`,
                )}
                {button(
                  "session-stop",
                  `session-stop:${s.key}`,
                  () => api.stopSession(row.id, s.key),
                  ` ${sessionName(s, i)}`,
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canNew &&
        button(
          "session-new",
          "session-new",
          () => {
            const target = newSessionTarget(row, newToken());
            return Promise.resolve(
              target ? openProject(target) : { ok: false, reason: "The project is not on." },
            );
          },
          "",
        )}
    </div>
  );
}
