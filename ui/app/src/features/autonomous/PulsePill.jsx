// The Pulse LED with the ids and classes of ui/index.html:52-60, painted as
// ui/client/features/pulse/pulse.js. The tooltip's relative times use the time the pulse slice last
// changed (the old page's staleness too): `now` is stamped in an effect keyed on the slice.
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
