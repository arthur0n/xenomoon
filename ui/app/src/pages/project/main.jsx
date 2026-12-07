// Project page entry: the whole ui/agent-ui.css, the shell mounted into #root of ui/app/project.html,
// and the page's one websocket. The socket starts here at module level, never in an effect, so
// StrictMode's second effect run cannot open another; this module exports nothing, so an edit to it
// is no Fast Refresh boundary and reloads the whole page, socket included.
/// <reference types="vite/client" />
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../../../agent-ui.css";
import { appStore } from "../../core/store.js";
import { makeConnection } from "../../core/connection.js";
import { projectInfo } from "../../core/project-info.js";
import Composer from "../../features/chat/Composer.jsx";
import App from "./App.jsx";
import { applyPanelClasses, readStartPanels } from "./usePanels.js";

const root = document.getElementById("root");
if (!root) throw new Error("project: #root is missing from ui/app/project.html");

// Start panel state (stored choice, else the window's default) with both classes put on body once
// before mount, so the first paint already has the right grid; App starts from the same
// object and its effect keeps body in step afterwards.
const startPanels = readStartPanels();
applyPanelClasses(document.body, startPanels);

const connection = makeConnection({
  store: appStore,
  host: location.host,
  search: location.search,
  WebSocket,
});
connection.start();
// The project folder (for shortened paths), fetched once; a failure only leaves paths in full.
void projectInfo.load();

createRoot(root).render(
  <StrictMode>
    <App
      send={connection.send}
      composer={<Composer send={connection.send} />}
      initialPanels={startPanels}
    />
  </StrictMode>,
);
