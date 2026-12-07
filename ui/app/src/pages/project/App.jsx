// The project page's shell with the regions, ids and classes of ui/index.html: the top bar (side
// panel toggle, brand, approvals pill, session status, activity toggle), the body grid (side
// panel, chat, activity panel) and the small-screen scrim. Panel state lives in usePanels (body
// classes drive the grid). The composer comes in as `composer`.
import { useState } from "react";
import { PANELS, panelButton } from "../../core/panel-prefs.js";
import { useStore } from "../../core/store.js";
import RunningStrip from "../../features/activity/RunningStrip.jsx";
import ApprovalsPill from "../../features/approvals/ApprovalsPill.jsx";
import ChatList from "../../features/chat/ChatList.jsx";
import ActivityPanel from "./ActivityPanel.jsx";
import Sidebar from "./Sidebar.jsx";
import usePanels from "./usePanels.js";

const MARK = new URL("../../../../assets/mark.webp", import.meta.url).href;

/** The XenomoonForge mark and word (index.html:30-33); `busy` while the hive works (statusbar.js:108). */
function Brand() {
  const busy = useStore((s) => s.busy);
  return (
    <div className={busy ? "brand busy" : "brand"}>
      <img className="brand-mark" src={MARK} alt="" width="26" height="26" />
      <span className="brand-word">
        Xenomoon<b>Forge</b>
      </span>
    </div>
  );
}

/** The connection dot and model name (index.html:68-71), painted as statusbar.js:13-19,77-88 does:
 * the dot pulses while the socket is open; the text is the model once open, "disconnected" after
 * the socket has been open once, else "connecting…". */
function SessionStatus() {
  const open = useStore((s) => s.connection.open);
  const model = useStore((s) => s.session.model);
  const [everOpen, setEverOpen] = useState(false);
  if (open && !everOpen) setEverOpen(true);
  const text = open ? model || "connecting…" : everOpen ? "disconnected" : "connecting…";
  return (
    <span className="session-status">
      <span className={open ? "dot pulse" : "dot"} id="conn-dot" />
      <span className="mono" id="model-name">
        {text}
      </span>
    </span>
  );
}

const TOGGLE_LABEL = { sidebar: "Toggle side panel", activity: "Toggle activity panel" };

/** A topbar panel toggle (index.html:20-29 and 89-97), painted as resize.js:57-64 does.
 * @param {{ name: import("../../core/panel-prefs.js").PanelName, collapsed: boolean,
 * onToggle: () => void }} props */
function PanelToggle({ name, collapsed, onToggle }) {
  const b = panelButton(name, collapsed);
  return (
    <button
      className="rail-toggle"
      id={PANELS[name].btnId}
      type="button"
      title={b.title}
      aria-label={TOGGLE_LABEL[name]}
      aria-expanded={b.ariaExpanded}
      onClick={onToggle}
    >
      {b.glyph}
    </button>
  );
}

/** @param {{ send: (msg: object) => void, composer?: import("react").ReactNode,
 * initialPanels?: import("../../core/panel-prefs.js").PanelState }} props - `send`: the socket send
 * the cards answer through; `composer`: the composer zone; `initialPanels`: the start state main.jsx
 * already put on body */
export default function App({ send, composer = null, initialPanels }) {
  const { panels, toggleSidebar, toggleActivity, tapScrim } = usePanels(initialPanels);
  return (
    <div className="app">
      <header className="topbar">
        <PanelToggle name="sidebar" collapsed={panels.sidebar} onToggle={toggleSidebar} />
        <Brand />
        <div className="topbar-right">
          <ApprovalsPill />
          <SessionStatus />
          <PanelToggle name="activity" collapsed={panels.activity} onToggle={toggleActivity} />
        </div>
      </header>
      <div className="app-body">
        <Sidebar send={send} />
        <main className="main">
          <ChatList send={send} />
          <RunningStrip send={send} />
          {composer}
        </main>
        <ActivityPanel send={send} />
      </div>
      {/* Shown by agent-ui.css on small screens while a drawer is open (= scrimShown). */}
      <div className="scrim" id="scrim" aria-hidden="true" onClick={tapScrim} />
    </div>
  );
}
