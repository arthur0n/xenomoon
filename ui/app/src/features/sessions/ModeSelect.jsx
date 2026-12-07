// The tool-approval mode select (index.html:63-67, main.js:45-47). It shows only what the server
// confirmed: a pick sends `{ type: "policy", value }` and writes nothing; the server's echo
// (session-client-messages.js) sets the store's policy. Disabled while the connection is not open.
// Rules: mode-view.js.
import { useStore } from "../../core/store.js";
import { MODE_OPTIONS, modeView, pickMessage } from "./mode-view.js";

/** @param {{ send: (msg: object) => void }} props */
export default function ModeSelect({ send }) {
  const policy = useStore((s) => s.policy);
  const open = useStore((s) => s.connection.open);
  const view = modeView({ policy, open });
  return (
    <select
      className="mode-select"
      id="mode-select"
      aria-label="Tool approval mode"
      value={view.value}
      disabled={view.disabled}
      title={view.title}
      onChange={(e) => {
        const msg = pickMessage(e.currentTarget.value);
        if (msg) send(msg);
      }}
    >
      {MODE_OPTIONS.map(([value, text]) => (
        <option key={value} value={value}>
          {text}
        </option>
      ))}
    </select>
  );
}
