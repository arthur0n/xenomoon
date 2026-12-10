// The setup notice at the top of the chat column: while /api/state says the project is not set up
// (`needsSetup`), one line and a "Start setup" button. Nothing runs before the click; the click
// sends one `start_setup`. The button stays disabled after the click until the server's
// `setup_started` hides the notice (main.jsx clears the flag in the project-info store) or the
// connection drops, and it is disabled while the connection is not open. Once hidden, the click is
// forgotten: a newer state that shows the notice again gives a usable button.
import { useEffect, useRef, useState } from "react";
import { useStore } from "../../core/store.js";
import { projectInfo, useNeedsSetup } from "../../core/project-info.js";

/** @param {{ send: (msg: object) => void,
 * store?: import("../../core/project-info.js").ProjectInfoStore }} props - `store`: defaults to
 * the page's `projectInfo` */
export default function SetupNotice({ send, store = projectInfo }) {
  const needsSetup = useNeedsSetup(store);
  const open = useStore((s) => s.connection.open);
  const [sent, setSent] = useState(false);
  // The ref also stops a second click that lands before the disabled button is drawn.
  const sentRef = useRef(false);
  // A dropped connection, or a hidden notice, gives the button back: adjust the held state during
  // render, guarded.
  if (sent && (!open || !needsSetup)) setSent(false);
  useEffect(() => {
    if (!open || !needsSetup) sentRef.current = false;
  }, [open, needsSetup]);
  if (!needsSetup) return null;
  return (
    <div className="project-banner setup-notice" id="setup-notice">
      <span>This project is not set up yet</span>
      <button
        className="btn primary"
        id="start-setup"
        disabled={!open || sent}
        onClick={() => {
          if (sentRef.current) return;
          sentRef.current = true;
          setSent(true);
          send({ type: "start_setup" });
        }}
      >
        Start setup
      </button>
    </div>
  );
}
