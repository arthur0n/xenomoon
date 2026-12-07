// The side panel's last section, `section.rail-section.rail-more` of ui/index.html:171-211:
// the tab bar (Promote, Design, Agents, Skills, Tokens, rescan) and the two panes, mirroring
// renderTab/showPane/initProjectTabs of ui/client/features/project/project-tree.js. Rules:
// ./project-view.js. ProjectPane renders the banner and the tree only while a project tab is on.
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
      <div className="wb-tabs">
        <div className="wb-tabs-primary" role="tablist">
          <button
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
            className={`wb-tab${on("assets")}`}
            data-tab="assets"
            onClick={() => {
              pick("assets");
            }}
          >
            Design
            <span className="wb-count" id="design-tabcount">
              {counts.design}
            </span>
          </button>
        </div>
        <div className="wb-tabs-secondary" role="tablist">
          <button
            className={`wb-subtab${on("agents")}`}
            data-tab="agents"
            onClick={() => {
              pick("agents");
            }}
          >
            Agents<span className="count">{counts.agents}</span>
          </button>
          <button
            className={`wb-subtab${on("skills")}`}
            data-tab="skills"
            onClick={() => {
              pick("skills");
            }}
          >
            Skills<span className="count">{counts.skills}</span>
          </button>
          <button
            className={`wb-subtab${on("tokens")}`}
            data-tab="tokens"
            onClick={() => {
              pick("tokens");
            }}
          >
            Tokens
          </button>
          <button
            className="icon-btn wb-refresh"
            id="refresh"
            title="Rescan the project"
            aria-label="Rescan the project"
            onClick={() => void projectInfo.reload()}
          >
            ↺
          </button>
        </div>
      </div>

      <div className="rail-body">
        <div className="wb-pane" id="promotions-pane" hidden={pane !== "promotions"}>
          <PromotionsPane send={send} />
        </div>
        <div className="wb-pane" id="project-pane" hidden={pane !== "project"}>
          {pane === "project" ? (
            <ProjectPane tab={/** @type {"assets" | "agents" | "skills" | "tokens"} */ (tab)} />
          ) : null}
        </div>
      </div>
    </section>
  );
}
