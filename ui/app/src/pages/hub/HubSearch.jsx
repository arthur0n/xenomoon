// The header's project search: filters the rows by name as the owner types (App.jsx applies it).
// ⌘K or Ctrl+K anywhere on the page focuses it; Escape inside it clears it. It runs no command.
import { useEffect, useRef } from "react";
import Icon from "./icons.jsx";

/** The shortcut as this machine writes it. */
const KEY_HINT =
  typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform)
    ? "⌘K"
    : "Ctrl K";

/** @param {{ value: string, onChange: (value: string) => void }} props */
export default function HubSearch({ value, onChange }) {
  const input = useRef(/** @type {HTMLInputElement | null} */ (null));
  useEffect(() => {
    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        input.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <div className="hub-search" role="search">
      <Icon name="search" />
      <input
        ref={input}
        type="search"
        className="hub-search-input"
        aria-label="Jump to a project"
        placeholder="Jump to a project"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onChange("");
        }}
      />
      <kbd className="hub-search-key" aria-hidden="true">
        {KEY_HINT}
      </kbd>
    </div>
  );
}
