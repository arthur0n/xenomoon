// The running-agents strip : one painted chip per in-flight
// sub-agent with its elapsed time, a ✕ for background workers and the turn "■ Stop". Timers,
// stops and the stale sweep live in running-driver.js (one driver per mount, disposed on cleanup);
// the tick only stores `now` so the elapsed texts redraw each second.
import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { paint } from "../../core/agents.js";
import { usePathFolders } from "../../core/project-info.js";
import { appStore, useStore } from "../../core/store.js";
import { chipView, fmt } from "./activity-view.js";
import { makeRunningDriver } from "./running-driver.js";

/** @typedef {import("../../core/state.js").RunningAgent} RunningAgent */
/** @typedef {import("./running-driver.js").RunningDriver} RunningDriver */

/** One chip. @param {{ r: RunningAgent, now: number, folders: import("../../core/paths.js").PathFolders,
 * onStop: (r: RunningAgent) => void }} props */
function RunningChip({ r, now, folders, onStop }) {
  const v = chipView(r, folders);
  const ref = useCallback(
    /** @param {HTMLDivElement | null} node */ (node) => {
      if (node) paint(node, r.label);
    },
    [r.label],
  );
  const elapsed = Math.max(0, Math.floor((now - r.started) / 1000));
  return (
    <div
      className={v.stopping ? "running-agent stopping" : "running-agent"}
      data-started={String(r.started)}
      ref={ref}
    >
      <span className="status-dot" />
      <span className="agent-name">{v.label}</span>
      {v.desc ? <span className="running-target">{v.desc}</span> : null}
      <span className="elapsed">{fmt(elapsed)}</span>
      {v.stopping ? (
        <span className="running-target">stopping…</span>
      ) : v.canStop ? (
        <button
          className="chip-stop"
          type="button"
          title="Stop this background agent"
          onClick={() => {
            onStop(r);
          }}
        >
          ✕
        </button>
      ) : null}
    </div>
  );
}

/** Wrapped so the platform timers are never called as methods of the deps object. */
const PLATFORM = {
  setInterval: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setInterval(fn, ms),
  clearInterval: (/** @type {unknown} */ h) => {
    clearInterval(/** @type {ReturnType<typeof setInterval>} */ (h));
  },
  setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ ms) => setTimeout(fn, ms),
  clearTimeout: (/** @type {unknown} */ h) => {
    clearTimeout(/** @type {ReturnType<typeof setTimeout>} */ (h));
  },
  now: () => Date.now(),
};

/** @param {{ send: (msg: object) => void }} props */
export default function RunningStrip({ send }) {
  const running = useStore((s) => s.running);
  const folders = usePathFolders();
  const [now, setNow] = useState(0);
  const [driver, setDriver] = useState(/** @type {RunningDriver | null} */ (null));

  useEffect(() => {
    const d = makeRunningDriver({ store: appStore, send, ...PLATFORM });
    const off = d.onTick(setNow);
    setDriver(d);
    return () => {
      off();
      d.dispose();
    };
  }, [send]);

  useEffect(() => {
    driver?.sync(running);
  }, [driver, running]);

  // Fresh clock before the chips are painted, so a new chip never shows a stale elapsed time.
  useLayoutEffect(() => {
    if (running.length) setNow(Date.now());
  }, [running]);

  const onStop = useCallback(
    /** @param {RunningAgent} r */ (r) => {
      driver?.stopAgent(r);
    },
    [driver],
  );

  return (
    <div
      className="running-agents"
      id="running-agents"
      style={running.length ? undefined : { display: "none" }}
    >
      {running.map((r) => (
        <RunningChip key={r.id} r={r} now={now} folders={folders} onStop={onStop} />
      ))}
      {running.length ? (
        <button
          className="running-stop"
          type="button"
          title="Stop the hive — interrupt the current turn (background agents have their own ✕)"
          onClick={() => {
            driver?.stopTurn();
          }}
        >
          ■ Stop
        </button>
      ) : null}
    </div>
  );
}
