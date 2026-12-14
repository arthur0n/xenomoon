// One project row: name, state label, domain, waiting text or activity, address while on, its
// sessions (SessionList, in its own PartGuard) and the buttons its `actions` (rows.js) allow: Open,
// Start, Stop, and Go idle or Continue (pauseActionOf, #168) (RowButton). A running request marks its button busy and blocks the row's buttons, a
// refusal stays on the row in words until the next success; both live in row-ops.js (keyed by row
// id), so they survive the row moving to another group.

import { openProject } from "./open-project.js";
import { nameText, pauseActionOf, portText, waitingText } from "../../../../lib/hub-rows.js";
import { rowOpenTarget } from "../../../../lib/hub-sessions.js";
import { nameOf } from "./rows.js";
import RowButton from "./RowButton.jsx";
import SessionList from "./SessionList.jsx";
import { PartGuard } from "../../components/PartGuard.jsx";

/** @typedef {ReturnType<typeof import("./hub-api.js").makeHubApi>} HubApi */
/** @typedef {import("./hub-api.js").RowResult} RowResult */
/** @typedef {import("./rows.js").RowItem} RowItem */
/** @typedef {import("./row-ops.js").Busy} Busy */
/** @typedef {import("./row-ops.js").RowOp} RowOp */

/**
 * @param {{
 *   item: RowItem,
 *   api: HubApi,
 *   op: RowOp,
 *   stale: boolean,
 *   run: (id: string, kind: Busy, call: () => Promise<RowResult>) => boolean,
 * }} props */
export default function ProjectRow({ item, api, op, stale, run }) {
  const { row, screen, actions, address } = item;
  const { busy, problem } = op;
  const pause = pauseActionOf(row);

  /** @param {Busy} kind @param {() => Promise<RowResult>} call @param {string} variant */
  const button = (kind, call, variant) => (
    <RowButton
      kind={kind}
      call={call}
      variant={variant}
      rowId={row.id}
      busy={busy}
      stale={stale}
      run={run}
      label={(text) => `${text} ${row.name}`}
    />
  );

  return (
    <li
      className="row"
      data-row={row.id}
      data-state={screen.state}
      aria-busy={busy !== null || undefined}
    >
      <span className="marker" aria-hidden="true" />
      <div className="row-main">
        <h3 className="row-name">{nameText(row)}</h3>
        <p className="row-meta">
          <span className="row-state">{screen.label}</span>
          {screen.idleNote && <span className="row-idle-note">{screen.idleNote}</span>}
          {screen.domain && <span className="row-domain">{screen.domain}</span>}
          {address ? (
            <span className="mono row-address">{address}</span>
          ) : (
            portText(row) !== null && <span className="mono row-port">{portText(row)}</span>
          )}
        </p>
        {screen.activity && <p className="row-activity">{screen.activity}</p>}
        {screen.waiting !== undefined && <p className="row-waiting">{waitingText(screen)}</p>}
        <PartGuard part={`${nameOf(row) || "project"} session list`}>
          <SessionList row={row} api={api} busy={busy} stale={stale} run={run} />
        </PartGuard>
        {problem && (
          <p className="row-problem" role="alert">
            {problem.reason}
          </p>
        )}
      </div>
      <div className="row-actions">
        {actions.open &&
          address &&
          button(
            "open",
            () => {
              // The row's session in its own tab, the one session Open uses (#192).
              const target = rowOpenTarget(row);
              return Promise.resolve(
                target ? openProject(target) : { ok: false, reason: "The project is not on." },
              );
            },
            "btn-quiet",
          )}
        {actions.start && button("start", () => api.startRow(row.id), "")}
        {pause && button(pause, () => api.pauseRow(row.id, pause), "btn-quiet")}
        {actions.stop && button("stop", () => api.stopRow(row.id), "btn-quiet")}
      </div>
    </li>
  );
}
