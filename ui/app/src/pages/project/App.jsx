// The project page's shell with the regions: the top bar
// (Topbar.jsx), the body grid (side panel, chat, activity panel) and the small-screen scrim.
// Panel state lives in usePanels (body classes drive the grid). The composer comes in as `composer`.
// Each of the five parts (the setup notice above the chat is one) sits in its own guard; ProjectPage adds the page guard (main.jsx mounts it).
import { PartGuard } from "../../components/PartGuard.jsx";
import RunningStrip from "../../features/activity/RunningStrip.jsx";
import ChatList from "../../features/chat/ChatList.jsx";
import SetupNotice from "../../features/project/SetupNotice.jsx";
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
      {/* A crashed part's message takes the part's own element and class: same grid cell, same
          body-class hiding, same small-screen drawer. */}
      <PartGuard part="top bar" as="header" className="topbar">
        <Topbar
          send={send}
          panels={panels}
          onToggleSidebar={toggleSidebar}
          onToggleActivity={toggleActivity}
        />
      </PartGuard>
      <div className="app-body">
        <PartGuard part="side panel" as="aside" className="sidebar">
          <Sidebar send={send} />
        </PartGuard>
        {/* Both seams sit here in ui/index.html's order; pages/project/frame.css places them absolutely. */}
        <Resizer name="sidebar" />
        <Resizer name="activity" />
        <main className="main">
          {/* Above the transcript, so a first-time user sees it at once; its own part. */}
          <PartGuard part="setup notice">
            <SetupNotice send={send} />
          </PartGuard>
          <PartGuard part="chat">
            <ChatList send={send} />
            <RunningStrip send={send} />
            {composer}
          </PartGuard>
        </main>
        <PartGuard part="activity panel" as="aside" className="activity">
          <ActivityPanel send={send} />
        </PartGuard>
      </div>
      {/* Shown by small-screens.css on small screens while a drawer is open (= scrimShown). */}
      <div className="scrim" id="scrim" aria-hidden="true" onClick={tapScrim} />
    </div>
  );
}

/** @typedef {Parameters<typeof App>[0]} AppProps */

/** The whole project page as main.jsx mounts it: <App /> inside the outermost (page) guard.
 * @param {AppProps} props @returns {import("react").JSX.Element} */
export function ProjectPage(props) {
  return (
    <PartGuard part="project page" page>
      <App {...props} />
    </PartGuard>
  );
}
