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
import Composer from "../../features/chat/Composer.jsx";
import App from "./App.jsx";

const root = document.getElementById("root");
if (!root) throw new Error("project: #root is missing from ui/app/project.html");

// Both side panels are collapsed, as the old page's toggles do (client/core/resize.js:86,96): the
// grid keeps only the chat column (agent-ui.css:172-174, 3748-3753). Set once before mount, so no
// effect (and no StrictMode double run) is involved.
document.body.classList.add("sidebar-collapsed", "hide-activity");

const connection = makeConnection({
  store: appStore,
  host: location.host,
  search: location.search,
  WebSocket,
});
connection.start();

createRoot(root).render(
  <StrictMode>
    <App send={connection.send} composer={<Composer send={connection.send} />} />
  </StrictMode>,
);
