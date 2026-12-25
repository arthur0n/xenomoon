// One project row, compact: state marker; name with the state label under it; a chip and ONE line of
// text (the activity, the waiting text or the project's last line; full text in `title`), the address
// and the session count under it; then the buttons its `actions` (rows.js) allow: New session, Go idle
// or Continue (pauseActionOf, #168), Stop as icon buttons, then Open, or Start while off (RowButton). A
// "needs-you" row is drawn as a card (`card`): name, domain, the waiting text large, once, and the
// buttons. A webapp row with a known repo and the weekly check on its main branch shows a "Weekly health" link (#203, #258). Two or more sessions draw their lines under the row (SessionList, in its own PartGuard).
// A running request marks its button busy and blocks the row's buttons, a refusal stays on the row in
// words until the next success; both live in row-ops.js (keyed by row id), so they survive the row
// moving to another group.

import { openProject } from "./open-project.js";
import { nameText, pauseActionOf, portText, waitingText } from "../../../../lib/hub-rows.js";
import { rowOpenTarget } from "../../../../lib/hub-sessions.js";
import { nameOf, newSessionTarget, sessionsOf } from "./rows.js";
import RowButton from "./RowButton.jsx";
import { plainText } from "./plain-text.js";
import SessionList from "./SessionList.jsx";
import { PartGuard } from "../../components/PartGuard.jsx";

/** @typedef {ReturnType<typeof import("./hub-api.js").makeHubApi>} HubApi */
/** @typedef {import("./hub-api.js").RowResult} RowResult */
/** @typedef {import("./rows.js").RowItem} RowItem */
/** @typedef {import("./rows.js").RowScreen} RowScreen */
/** @typedef {import("./row-ops.js").Busy} Busy */
/** @typedef {import("./row-ops.js").RowOp} RowOp */

let clicks = 0;
/** A token new for every click: the time and a counter, so two clicks in one millisecond differ. */
const newToken = () => `${Date.now().toString(36)}${(clicks++).toString(36)}`;

/** The short word of the chip for a state without a tool. @type {Partial<Record<string, string>>} */
const CHIP = { "needs-you": "asks", working: "working", idle: "idle", stuck: "stuck" };

/** An activity that starts with a tool name ("Read a.js", "Bash cd /x"): the tool as the chip. */
const TOOL = /^([A-Z][A-Za-z]*)\s+(\S.*)$/s;

/** The row's chip and its one line of text: a working row's tool and the rest of its activity, a
 * waiting row's question, else the project's last line.
 * @param {RowItem["row"]} row @param {RowScreen} screen @returns {{ chip: string, text: string }} */
function lineOf(row, screen) {
  const chip = CHIP[screen.state] ?? "";
  if (screen.activity) {
    const m = TOOL.exec(screen.activity);
    return m ? { chip: m[1] ?? chip, text: m[2] ?? "" } : { chip, text: screen.activity };
  }
  const waiting = waitingText(screen);
  if (waiting !== undefined) return { chip, text: waiting };
  const last = /** @type {unknown} */ (row.status?.lastLine);
  return { chip, text: row.state === "on" && typeof last === "string" ? last : "" };
}

/** The link to the project's weekly health issue (#203), or nothing; hub-api.js does not check the
 * field, so only an https URL is drawn. @param {{ row: RowItem["row"] }} props */
function WeeklyLink({ row }) {
  const weekly = /** @type {unknown} */ (row.weekly);
  if (typeof weekly !== "string" || !weekly.startsWith("https://")) return null;
  return (
    <a className="row-weekly" href={weekly} target="_blank" rel="noreferrer">
      Weekly health
    </a>
  );
}

/** @param {number} n */
const sessionCount = (n) => `${n} ${n === 1 ? "session" : "sessions"}`;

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
  const sessions = sessionsOf(row);
  const card = screen.state === "needs-you";
  const { chip, text } = lineOf(row, screen);

  /** @param {Busy} kind @param {() => Promise<RowResult>} call @param {string} variant
   * @param {import("./icons.jsx").IconName} [icon] */
  const button = (kind, call, variant, icon) => (
    <RowButton
      kind={kind}
      call={call}
      variant={variant}
      rowId={row.id}
      busy={busy}
      stale={stale}
      run={run}
      label={(t) => `${t} ${row.name}`}
      icon={icon}
    />
  );

  const meta = (
    <p className="row-meta">
      {address ? (
        <span className="mono row-address">{address}</span>
      ) : (
        portText(row) !== null && <span className="mono row-port">{portText(row)}</span>
      )}
      {address && <span className="row-count">{sessionCount(sessions.length)}</span>}
      {screen.idleNote && <span className="row-idle-note">{screen.idleNote}</span>}
      <WeeklyLink row={row} />
    </p>
  );

  return (
    <li
      className={card ? "row row-card" : "row"}
      data-row={row.id}
      data-state={screen.state}
      aria-busy={busy !== null || undefined}
    >
      <span className="marker" aria-hidden="true" />
      <div className="row-id">
        <h3 className="row-name">{nameText(row)}</h3>
        <p className="row-state">
          {screen.label}
          {card && screen.domain && <span className="row-domain">{screen.domain}</span>}
        </p>
      </div>
      {card ? (
        <div className="row-body">
          <p className="row-waiting" title={text || undefined}>
            {plainText(text)}
          </p>
          {meta}
        </div>
      ) : (
        <div className="row-body">
          {(chip || text) && (
            <p className="row-line">
              {chip && <span className="row-chip mono">{chip}</span>}
              <span className="row-text" title={text || undefined}>
                {plainText(text)}
              </span>
            </p>
          )}
          {meta}
        </div>
      )}
      <div className="row-actions">
        {newSessionTarget(row, "") !== null &&
          button(
            "session-new",
            () => {
              const target = newSessionTarget(row, newToken());
              return Promise.resolve(
                target ? openProject(target) : { ok: false, reason: "The project is not on." },
              );
            },
            "btn-icon",
            "plus",
          )}
        {pause &&
          button(
            pause,
            () => api.pauseRow(row.id, pause),
            "btn-icon",
            pause === "idle" ? "pause" : "play",
          )}
        {actions.stop && button("stop", () => api.stopRow(row.id), "btn-icon", "stop")}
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
      </div>
      {sessions.length > 1 && (
        <div className="row-wide">
          <PartGuard part={`${nameOf(row) || "project"} session list`}>
            <SessionList
              row={row}
              sessions={sessions}
              api={api}
              busy={busy}
              stale={stale}
              run={run}
            />
          </PartGuard>
        </div>
      )}
      {problem && (
        <p className="row-problem row-wide" role="alert">
          {problem.reason}
        </p>
      )}
    </li>
  );
}
