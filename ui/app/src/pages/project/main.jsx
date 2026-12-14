// Project page entry: the tokens (core/tokens.css) then the page's styles (./project.css), the shell mounted into #root of ui/app/project.html,
// and the page's one websocket. The socket starts here at module level, never in an effect, so
// StrictMode's second effect run cannot open another; this module exports nothing, so an edit to it
// is no Fast Refresh boundary and reloads the whole page, socket included.
/// <reference types="vite/client" />
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../core/tokens.css";
import "./project.css";
import { appStore } from "../../core/store.js";
import { makeConnection } from "../../core/connection.js";
import { makeTabBinding } from "../../core/tab-binding.js";
import { projectInfo } from "../../core/project-info.js";
import { browserStorage, restoreWidths } from "../../core/panel-widths.js";
import { sessions } from "../../features/sessions/sessions-data.js";
import { agents, makeAgentsPoller } from "../../features/agents-portal/agents-data.js";
import Composer from "../../features/chat/Composer.jsx";
import { ProjectPage } from "./App.jsx";
import { applyPanelClasses, readStartPanels } from "./usePanels.js";

const root = document.getElementById("root");
if (!root) throw new Error("project: #root is missing from ui/app/project.html");

// Start panel state (stored choice, else the window's default) with both classes put on body once
// before mount, so the first paint already has the right grid; App starts from the same
// object and its effect keeps body in step afterwards.
const startPanels = readStartPanels();
applyPanelClasses(document.body, startPanels);
// Stored panel widths onto the root variables before the first paint, as restorePanelWidths does.
restoreWidths(browserStorage, (cssVar, px) => {
  document.documentElement.style.setProperty(cssVar, px + "px");
});

// Each hello after the first is a reconnect: setup may have started meanwhile, so the project state
// is fetched again (the first one is covered by load() below).
let hellos = 0;
// The tab takes its session's name and address, and lets go of them when the session closes (#192).
const bindTab = makeTabBinding(window);
const connection = makeConnection({
  store: appStore,
  host: location.host,
  search: location.search,
  WebSocket,
  // A finished turn reloads the project state (agents may have
  // created files). Setup started (on this page or another) hides the setup notice.
  onMessage: (msg) => {
    if (msg.type === "event" && msg.message.type === "result") void projectInfo.reload();
    if (msg.type === "setup_started") projectInfo.setupStarted();
    if (msg.type === "hello" && hellos++ > 0) void projectInfo.reload();
    bindTab(msg);
  },
});
connection.start();
// The project state (folder for shortened paths), fetched once; a failure only leaves paths in full.
void projectInfo.load();
// The recent sessions list; a failure leaves it empty.
void sessions.load();
// The external agents catalog: now, after 15 s, then every 2 min; browser
// timers wrapped so they are not called detached from window.
makeAgentsPoller({
  load: agents.load,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (h) => {
    clearTimeout(/** @type {number} */ (h));
  },
  setInterval: (fn, ms) => setInterval(fn, ms),
  clearInterval: (h) => {
    clearInterval(/** @type {number} */ (h));
  },
}).start();

createRoot(root).render(
  <StrictMode>
    <ProjectPage
      send={connection.send}
      composer={<Composer send={connection.send} />}
      initialPanels={startPanels}
    />
  </StrictMode>,
);
