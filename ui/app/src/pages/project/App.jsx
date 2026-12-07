// The project page's shell with the regions, ids and classes of ui/index.html: the top bar
// (Topbar.jsx), the body grid (side panel, chat, activity panel) and the small-screen scrim.
// Panel state lives in usePanels (body classes drive the grid). The composer comes in as `composer`.
import RunningStrip from "../../features/activity/RunningStrip.jsx";
import ChatList from "../../features/chat/ChatList.jsx";
import ActivityPanel from "./ActivityPanel.jsx";
import Resizer from "./Resizer.jsx";
import Sidebar from "./Sidebar.jsx";
import Topbar from "./Topbar.jsx";
import usePanels from "./usePanels.js";

/** @param {{ send: (msg: object) => void, composer?: import("react").ReactNode,
 * initialPanels?: import("../../core/panel-prefs.js").PanelState }} props - `send`: the socket send
 * the cards answer through; `composer`: the composer zone; `initialPanels`: the start state main.jsx
 * already put on body */
export default function App({ send, composer = null, initialPanels }) {
  const { panels, toggleSidebar, toggleActivity, tapScrim } = usePanels(initialPanels);
  return (
    <div className="app">
      <Topbar
        send={send}
        panels={panels}
        onToggleSidebar={toggleSidebar}
        onToggleActivity={toggleActivity}
      />
      <div className="app-body">
        <Sidebar send={send} />
        {/* Both seams sit here in ui/index.html's order; agent-ui.css places them absolutely. */}
        <Resizer name="sidebar" />
        <Resizer name="activity" />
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
