// The Pulse LED with a tooltip. The tooltip's relative times use the time the pulse slice last
// changed (its staleness): `now` is stamped in an effect keyed on the slice.
import { useEffect, useState } from "react";
import { useStore } from "../../core/store.js";
import { pulseLed, pulseToggle } from "./pills-view.js";

/** @param {{ send: (msg: object) => void }} props */
export default function PulsePill({ send }) {
  const pulse = useStore((s) => s.pulse);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
  }, [pulse]);
  const led = pulseLed(pulse, now);
  return (
    <button
      className={led.className}
      id="pulse-btn"
      type="button"
      title={led.title}
      aria-label="Pulse — ambient landing sweep"
      onClick={() => {
        send(pulseToggle(pulse));
      }}
    >
      <span className={led.dotBeating ? "auto-dot beating" : "auto-dot"} id="pulse-dot" />
      <span id="pulse-label">{led.label}</span>
    </button>
  );
}
