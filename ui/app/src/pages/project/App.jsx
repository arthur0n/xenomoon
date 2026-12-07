// The project page's shell with the regions, ids and classes of ui/index.html: the top bar (brand,
// approvals pill, session status) and the body grid. The side panels have no content yet, so they are not rendered:
// main.jsx sets `sidebar-collapsed` and `hide-activity` on body, which turns .app-body into the one
// chat column the old page shows with both panels collapsed. The composer is passed in as
// `composer` (rendered under the chat list).
import { useState } from "react";
import { useStore } from "../../core/store.js";
import ApprovalsPill from "../../features/approvals/ApprovalsPill.jsx";
import ChatList from "../../features/chat/ChatList.jsx";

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

/** @param {{ send: (msg: object) => void, composer?: import("react").ReactNode }} props - `send`:
 * the socket send the approval cards answer through; `composer`: the composer zone */
export default function App({ send, composer = null }) {
  return (
    <div className="app">
      <header className="topbar">
        <Brand />
        <div className="topbar-right">
          <ApprovalsPill />
          <SessionStatus />
        </div>
      </header>
      <div className="app-body">
        <main className="main">
          <ChatList send={send} />
          {composer}
        </main>
      </div>
    </div>
  );
}
