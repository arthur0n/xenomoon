// The two buttons of every main-view answer card (#304): a ChoiceButton only selects (aria-pressed
// shows the pick, buttons.css draws it), and the one SendButton sends. The rules are in card-rules.js
// (pickChoice, choiceOnWords, canSend). The task board's TaskAnswer.jsx keeps click-send.
import { SEND_LABEL } from "./card-rules.js";

/** A choice: a click selects it, never sends. `className` is its hook class (ghost,
 * permission-other, pass-other, pass-file-btn, design-other); a choice is never primary.
 * @param {{ selected: boolean, disabled?: boolean, onPick: () => void, className?: string,
 *   title?: string, children: import("react").ReactNode }} props */
export function ChoiceButton({ selected, disabled = false, onPick, className, title, children }) {
  return (
    <button
      type="button"
      className={className ? `btn ${className}` : "btn"}
      aria-pressed={selected}
      title={title}
      disabled={disabled}
      onClick={onPick}
    >
      {children}
    </button>
  );
}

/** The one button that sends the card's answer. @param {{ disabled: boolean, onSend: () => void }} props */
export function SendButton({ disabled, onSend }) {
  return (
    <button type="button" className="btn primary" disabled={disabled} onClick={onSend}>
      {SEND_LABEL}
    </button>
  );
}
