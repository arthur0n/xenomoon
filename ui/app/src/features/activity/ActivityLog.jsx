// The activity log (activity-log.js + its markup in ui/index.html): head with the kind chips and
// the agent picklist, the rows newest on top, and the foot with "clear". Rows are keyed by entry
// index (the store log only grows), stamped once with the time they were first seen, and memoized
// so a new entry renders one row; a filtered-out row stays mounted with `display: none`.
import { memo, useMemo, useRef, useState } from "react";
import { useStore } from "../../core/store.js";
import { usePathFolders } from "../../core/project-info.js";
import AgentTag from "./AgentTag.jsx";
import { agentOptions, logRowView, rowVisible, timeText } from "./activity-view.js";

/** @typedef {import("../../../../lib/types.js").LogEntry} LogEntry */

const CHIPS = [
  { key: "all", label: "All" },
  { key: "tools", label: "Tools" },
  { key: "files", label: "Files" },
];

/** One log row. Props stay the same for an existing entry while the
 * filters are unchanged, so `memo` skips it when a new entry arrives.
 * @param {{ entry: LogEntry, time: string, folders: import("../../core/paths.js").PathFolders, chip: string,
 *   agent: string }} props */
function LogRowImpl({ entry, time, folders, chip, agent }) {
  const v = useMemo(() => logRowView(entry, folders), [entry, folders]);
  const [first, child] = v.who;
  const pill = v.pill;
  return (
    <div
      className={v.className}
      data-kind={v.kind}
      data-agents={v.agents}
      style={rowVisible(chip, agent, v) ? undefined : { display: "none" }}
    >
      <span className="log-time">{time}</span>
      <span className="log-agent">
        {first && <AgentTag name={first.name} />}
        {v.spawn && child && (
          <>
            <span className="arrow"> ▸ </span>
            <AgentTag name={child.name} />
          </>
        )}
      </span>
      {v.kind === "say" ? (
        <span className="log-text">{v.text}</span>
      ) : (
        <>
          {pill && (
            <span
              className={pill.className}
              style={
                pill.color
                  ? /** @type {import("react").CSSProperties} */ ({ "--hermes-pill": pill.color })
                  : undefined
              }
            >
              {pill.text}
            </span>
          )}
          <span className="log-detail">
            <bdo>{v.detail}</bdo>
          </span>
        </>
      )}
    </div>
  );
}
const LogRow = memo(LogRowImpl);

/** The three blocks of `aside.activity`; the panel that holds them mounts this. */
export default function ActivityLog() {
  const log = useStore((s) => s.activity);
  const folders = usePathFolders();
  const [chip, setChip] = useState("all");
  const [agent, setAgent] = useState("");
  const [clearedAt, setClearedAt] = useState(0);
  /** First-seen time per entry index; a slot is filled once and never recomputed. */
  const stamps = useRef(/** @type {string[]} */ ([]));
  // A shorter log (a replaced list) keeps no stale cut-off and no stale stamps; both steps are
  // idempotent, so StrictMode's second render sees the same values.
  if (clearedAt > log.length) setClearedAt(log.length);
  const times = stamps.current;
  if (times.length > log.length) times.length = log.length;
  for (let i = times.length; i < log.length; i++) times[i] = timeText(new Date());
  const options = useMemo(() => agentOptions(log), [log]);

  const rows = [];
  for (let i = log.length - 1; i >= clearedAt; i--) {
    const entry = log[i];
    if (!entry) continue;
    rows.push(
      <LogRow
        key={i}
        entry={entry}
        time={times[i] ?? ""}
        folders={folders}
        chip={chip}
        agent={agent}
      />,
    );
  }

  return (
    <>
      <div className="activity-head">
        <span className="side-label">Activity</span>
        <div className="filter-chips">
          {CHIPS.map((c) => (
            <button
              key={c.key}
              className={c.key === chip ? "filter-chip on" : "filter-chip"}
              data-filter={c.key}
              onClick={() => {
                setChip(c.key);
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
        <select
          className="agent-filter"
          id="agent-filter"
          aria-label="Filter activity by agent"
          value={agent}
          onChange={(e) => {
            setAgent(e.target.value);
          }}
        >
          <option value="">All agents</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <div className="log-scroll" id="log-scroll">
        {rows}
      </div>

      <div className="activity-foot">
        <span className="live-dot"></span>
        <span>live</span>
        <button
          className="icon-btn"
          id="clear-log"
          onClick={() => {
            setClearedAt(log.length);
          }}
        >
          clear
        </button>
      </div>
    </>
  );
}
