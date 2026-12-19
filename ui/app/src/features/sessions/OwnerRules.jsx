// The owner's two switches of this session in the top bar (#222): "Findings: answer by agent view"
// and "Design: approve", both off in a new session, and an "N answered" button that opens the
// lines written each time a switch answered (a short list under it that scrolls, and closes again).
// A click sends `owner_rules`; the server's `ownerRules` snapshot is what the switches show. In its
// own guard, so a crash here leaves the rest of the top bar.
import { useState } from "react";
import { PartGuard } from "../../components/PartGuard.jsx";
import { useStore } from "../../core/store.js";

/** @typedef {"findings" | "design"} SwitchName */
/** @type {ReadonlyArray<{ name: SwitchName, label: string }>} */
const SWITCHES = [
  { name: "findings", label: "Findings: answer by agent view" },
  { name: "design", label: "Design: approve" },
];

/** @param {{ send: (msg: object) => void }} props */
function OwnerRulesPart({ send }) {
  const rules = useStore((s) => s.ownerRules);
  const [open, setOpen] = useState(false);
  return (
    <div className="owner-rules" id="owner-rules">
      {SWITCHES.map(({ name, label }) => (
        <label key={name} className={rules[name] ? "owner-switch on" : "owner-switch"}>
          <input
            type="checkbox"
            role="switch"
            id={`owner-${name}`}
            checked={rules[name]}
            onChange={(e) => {
              send({ type: "owner_rules", [name]: e.currentTarget.checked });
            }}
          />
          <span>{label}</span>
        </label>
      ))}
      <button
        type="button"
        className="owner-answered"
        id="owner-answered"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
        }}
      >
        {rules.lines.length} answered
      </button>
      {open && (
        <ul className="owner-lines" id="owner-lines">
          {rules.lines.length === 0 && <li className="owner-line-none">No answer yet.</li>}
          {rules.lines.map((l, i) => (
            <li key={`${l.at}-${String(i)}`} title={l.at}>
              {l.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** @param {{ send: (msg: object) => void }} props */
export default function OwnerRules({ send }) {
  return (
    <PartGuard part="owner rules" className="owner-rules">
      <OwnerRulesPart send={send} />
    </PartGuard>
  );
}
