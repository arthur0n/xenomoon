// Hub page entry: one hub client for the page, and <HubPage /> (the app in its page guard) mounted
// into #root of ui/app/index.html. The tab reloads itself once per new hub build (build-reload.js).
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HubPage } from "./App.jsx";
import { makeHubApi } from "./hub-api.js";
import { withBuildReload } from "./build-reload.js";

const root = document.getElementById("root");
if (!root) throw new Error("hub: #root is missing from ui/app/index.html");

const api = withBuildReload(makeHubApi(), () => {
  location.reload();
});

createRoot(root).render(
  <StrictMode>
    <HubPage api={api} />
  </StrictMode>,
);
