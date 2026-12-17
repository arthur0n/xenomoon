// The side panel's last section, `section.rail-section.rail-more`: one tab row (Promote, Agents,
// rescan) and the two panes. Rules: ./project-view.js. ProjectPane renders the banner and the
// agents list only while the Agents tab is on. Skills and Tokens live in the Settings window.
import { useMemo, useState } from "react";
import { useStore } from "../../core/store.js";
import { projectInfo, useProject } from "../../core/project-info.js";
import {
  livePromotions,
  paneFor,
  pendingText,
  saveTab,
  startTab,
  tabCounts,
} from "./project-view.js";
import ProjectPane from "./ProjectPane.jsx";
import PromotionsPane from "./PromotionsPane.jsx";

/** The browser storage, or null where reading it throws. */
function storage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** @param {{ send: (msg: object) => void }} props */
export default function MoreSection({ send }) {
  const [tab, setTab] = useState(() => startTab(storage()));
  const project = useProject();
  const items = useStore((s) => s.promotions);
  const pending = useMemo(() => pendingText(livePromotions(items)), [items]);
  const counts = tabCounts(project);
  const pane = paneFor(tab);

  /** @param {string} next */
  const pick = (next) => {
    setTab(next);
    saveTab(storage(), next);
  };
  /** @param {string} t */
  const on = (t) => (t === tab ? " on" : "");

  return (
    <section className="rail-section rail-more">
      <div className="wb-tabs" role="tablist" aria-label="Project">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "promote"}
          className={`wb-tab${on("promote")}`}
          data-tab="promote"
          onClick={() => {
            pick("promote");
          }}
        >
          Promote
          <span className="wb-count" id="promote-tabcount">
            {pending}
          </span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "agents"}
          className={`wb-tab${on("agents")}`}
          data-tab="agents"
          onClick={() => {
            pick("agents");
          }}
        >
          Agents
          <span className="wb-count" id="agents-tabcount">
            {counts.agents}
          </span>
        </button>
        <button
          type="button"
          className="icon-btn wb-refresh"
          id="refresh"
          title="Rescan the project"
          aria-label="Rescan the project"
          onClick={() => void projectInfo.reload()}
        >
          ↺
        </button>
      </div>

      <div className="rail-body">
        <div className="wb-pane" id="promotions-pane" hidden={pane !== "promotions"}>
          <PromotionsPane send={send} />
        </div>
        <div className="wb-pane" id="project-pane" hidden={pane !== "project"}>
          {pane === "project" ? <ProjectPane /> : null}
        </div>
      </div>
    </section>
  );
}
