// The Settings window (#settings-modal), opened by the top bar's settings button: a vertical section
// list on the left (a tablist: click, or ArrowUp/ArrowDown/Home/End) and the chosen section on the
// right. Sections: "External agents" (features/agents-portal/AgentsSection.jsx), "Skills"
// (./SkillsSection.jsx, which also renders the setup wizard window above this one), "Tokens"
// (features/project/TokensPane.jsx) and "Orchestrator" (./OrchestratorSection.jsx, the model used
// from the next start). It opens on External agents. A section mounts the first time it
// shows, so Skills, Tokens and Orchestrator load nothing until chosen; it then stays mounted (hidden)
// while another section shows, so a draft survives a switch. Each section sits in its own guard: a
// crash shows in that section only. Rules: ./settings-sections.js.
import { useRef, useState } from "react";
import { Modal } from "../../components/Modal.jsx";
import { PartGuard } from "../../components/PartGuard.jsx";
import AgentsSection from "../agents-portal/AgentsSection.jsx";
import TokensPane from "../project/TokensPane.jsx";
import OrchestratorSection from "./OrchestratorSection.jsx";
import { FIRST_SECTION, SECTIONS, sectionAfterKey } from "./settings-sections.js";
import SkillsSection from "./SkillsSection.jsx";

/** @typedef {import("./settings-sections.js").SectionKey} SectionKey */

/** @param {SectionKey} key @returns {import("react").ReactNode} */
function sectionBody(key) {
  if (key === "skills") return <SkillsSection />;
  if (key === "tokens") return <TokensPane />;
  if (key === "orchestrator") return <OrchestratorSection />;
  return <AgentsSection />;
}

/** The window's content; mounts on each open. */
function SettingsWindow() {
  const [current, setCurrent] = useState(/** @type {SectionKey} */ (FIRST_SECTION));
  const [shown, setShown] = useState(() => new Set([FIRST_SECTION]));
  /** @type {import("react").RefObject<Partial<Record<SectionKey, HTMLButtonElement | null>>>} */
  const tabs = useRef({});

  /** @param {SectionKey} key */
  const choose = (key) => {
    setCurrent(key);
    setShown((s) => (s.has(key) ? s : new Set([...s, key])));
  };
  /** @param {import("react").KeyboardEvent<HTMLDivElement>} e */
  const onKeyDown = (e) => {
    const next = sectionAfterKey(current, e.key);
    if (!next) return;
    e.preventDefault();
    choose(next);
    tabs.current[next]?.focus();
  };

  return (
    <div className="settings-layout">
      <div
        className="settings-nav"
        role="tablist"
        aria-orientation="vertical"
        aria-label="Settings sections"
        onKeyDown={onKeyDown}
      >
        {SECTIONS.map((s) => {
          const on = s.key === current;
          return (
            <button
              key={s.key}
              ref={(node) => {
                tabs.current[s.key] = node;
              }}
              type="button"
              role="tab"
              id={`settings-tab-${s.key}`}
              className={on ? "settings-tab on" : "settings-tab"}
              aria-selected={on}
              aria-controls={`settings-panel-${s.key}`}
              tabIndex={on ? 0 : -1}
              onClick={() => {
                choose(s.key);
              }}
            >
              {s.label}
            </button>
          );
        })}
      </div>
      {SECTIONS.filter((s) => shown.has(s.key)).map((s) => (
        <div
          key={s.key}
          className="settings-panel"
          role="tabpanel"
          id={`settings-panel-${s.key}`}
          aria-labelledby={`settings-tab-${s.key}`}
          hidden={s.key !== current}
        >
          <PartGuard part={`${s.label} section`}>{sectionBody(s.key)}</PartGuard>
        </div>
      ))}
    </div>
  );
}

/** The window's frame: around its content, and around its guard's message after a crash.
 * @param {import("react").ReactNode} m */
export const settingsFrame = (m) => (
  <Modal name="settings" id="settings-modal" head="Settings" className="settings-window">
    {m}
  </Modal>
);

/** The Settings window "settings"; the top bar's settings button opens it. */
export default function SettingsModal() {
  return settingsFrame(<SettingsWindow />);
}
