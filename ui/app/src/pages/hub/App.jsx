// The hub page: every project as one row, fed only by the hub client's stream (hub-api.js) and the
// list logic of rows.js (groups, order, state, label, buttons). One group per rowSections section, in
// its order: "Needs you" (any domain) on top, then one per domain, then "No domain". The page adds the
// connection notices, the tab title, and each row's running request (row-ops.js), with focus put back
// on the same control when a row moves group.
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { PartGuard } from "../../components/PartGuard.jsx";
import HubHeader from "./HubHeader.jsx";
import HubPauseAll from "./HubPauseAll.jsx";
import HubNotices from "./HubNotices.jsx";
import ProjectRow from "./ProjectRow.jsx";
import { IDLE, makeRowOps } from "./row-ops.js";
import { nameOf, rowSections } from "./rows.js";
import { idleOf } from "../../../../lib/hub-rows.js";

/** @typedef {ReturnType<typeof import("./hub-api.js").makeHubApi>} HubApi */
/** @typedef {import("./hub-api.js").HubSnapshot} HubSnapshot */
/** @typedef {import("./rows.js").HubViewRow} HubViewRow */
/** @typedef {import("./rows.js").RowItem} RowItem */
/** @typedef {import("./row-ops.js").RowOps} RowOps */
/** @typedef {{ ops: RowOps, opMap: ReadonlyMap<string, import("./row-ops.js").RowOp>, stale: boolean }} OpsProps */

/** One section of rows.js as a group; "Needs you" draws its rows as cards (`g-needs`).
 * @param {{ section: import("./rows.js").RowSection, api: HubApi } & OpsProps} props */
function RowGroup({ section, api, ops, opMap, stale }) {
  const { key, title, items } = section;
  const id = useId();
  return (
    <section
      className={key === "needs-you" ? "group g-needs" : "group"}
      data-section={key}
      aria-labelledby={id}
    >
      <h2 id={id} className="group-title">
        {title} <span className="group-count">{items.length}</span>
      </h2>
      <ul className="rows">
        {items.map((item) => (
          <PartGuard key={item.row.id} part={`${nameOf(item.row) || "project"} row`} as="li">
            <ProjectRow
              item={item}
              api={api}
              op={opMap.get(item.row.id) ?? IDLE}
              stale={stale}
              run={ops.run}
            />
          </PartGuard>
        ))}
      </ul>
    </section>
  );
}

/** @param {{ api: HubApi, rowOps?: RowOps }} props `rowOps` for tests (an injected clock)
 * @returns {import("react").JSX.Element} */
export default function App({ api, rowOps }) {
  const [snapshot, setSnapshot] = useState(/** @type {HubSnapshot | null} */ (null));
  useEffect(() => api.subscribe(setSnapshot), [api]);

  // hub-api.js checks only id and state; the rows are the hub's HubViewRow (server.js:19-21).
  const rows = /** @type {HubViewRow[]} */ (/** @type {unknown} */ (snapshot?.rows ?? []));
  const sections = rowSections(rows);
  const needs = sections.find((s) => s.key === "needs-you")?.items ?? [];
  const stale = snapshot?.connection === "reconnecting";
  const [ops] = useState(() => rowOps ?? makeRowOps());
  const opMap = useSyncExternalStore(ops.subscribe, ops.snapshot);
  useEffect(() => ops.dispose, [ops]);
  // Each row as "id\tstate\tpaused": the effect runs again when a row comes, goes, or changes
  // state or paused value (a go idle settles on it, row-ops.js).
  const seen = rows.map((r) => `${r.id}\t${r.state}\t${String(idleOf(r).paused)}`).join("\n");
  useEffect(() => {
    const triples = seen
      ? seen.split("\n").map((l) => /** @type {[string, string, string]} */ (l.split("\t")))
      : [];
    ops.keep(
      triples.map(([id]) => id),
      new Map(triples.map(([id, state]) => [id, state])),
      new Map(triples.map(([id, , paused]) => [id, paused === "null" ? null : paused === "true"])),
    );
  }, [ops, seen]);
  const refocus = useRefocus();

  useEffect(() => {
    document.title = needs.length ? `(${needs.length}) XenomoonForge Hub` : "XenomoonForge Hub";
  }, [needs.length]);

  return (
    <div className="hub">
      <HubHeader connection={snapshot?.connection ?? "connecting"}>
        <PartGuard part="go idle all">
          <HubPauseAll api={api} stale={stale} />
        </PartGuard>
      </HubHeader>
      <main
        className="hub-main"
        data-stale={stale || undefined}
        onFocus={refocus.onFocus}
        onBlur={refocus.onBlur}
      >
        <HubNotices snapshot={snapshot} />
        {sections.map((section) => (
          <RowGroup
            key={section.key}
            section={section}
            api={api}
            ops={ops}
            opMap={opMap}
            stale={stale}
          />
        ))}
      </main>
    </div>
  );
}

/** The whole hub page as main.jsx mounts it: <App /> inside the outermost (page) guard.
 * @param {{ api: HubApi }} props @returns {import("react").JSX.Element} */
export function HubPage({ api }) {
  return (
    <PartGuard part="hub page" page>
      <App api={api} />
    </PartGuard>
  );
}

/** A row that moves group (into or out of "Needs you") is remounted, and its focused control with it. This remembers the last
 * focused row control (row id + control kind) and, after each render that left focus on the body,
 * focuses the same control of the same row when it still exists. A blur the user made (the element
 * is still in the page) forgets it. */
function useRefocus() {
  const last = useRef(/** @type {{ row: string, control: string, el: Element } | null} */ (null));
  useLayoutEffect(() => {
    const want = last.current;
    if (!want || (document.activeElement && document.activeElement !== document.body)) return;
    const sel = `[data-row="${CSS.escape(want.row)}"] [data-control="${CSS.escape(want.control)}"]`;
    const el = document.querySelector(sel);
    if (el instanceof HTMLElement) el.focus({ preventScroll: true });
    else last.current = null; // the row or its control is gone: never jump to it later
  });
  return {
    /** @param {import("react").FocusEvent} e */
    onFocus: (e) => {
      const t = e.target;
      const row = t.closest("[data-row]")?.getAttribute("data-row");
      const control = t.getAttribute("data-control");
      last.current = row && control ? { row, control, el: t } : null;
    },
    /** @param {import("react").FocusEvent} e */
    onBlur: (e) => {
      const t = e.target;
      queueMicrotask(() => {
        if (last.current?.el === t && t.isConnected) last.current = null;
      });
    },
  };
}
