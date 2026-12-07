// The "thinking…" row of the old page (chat.js:127-144): `div.msg-thinking` with a pulsing dot and
// the status text (the slice's label, "thinking…" when empty). Nothing when the slice is inactive.

/** @typedef {import("../../../../client/core/store.js").Thinking} ThinkingState */

/** @param {{ thinking: ThinkingState }} props */
export default function Thinking({ thinking }) {
  if (!thinking.active) return null;
  return (
    <div className="msg-thinking">
      <span className="thinking-dot" />
      <span className="thinking-status">{thinking.label || "thinking…"}</span>
    </div>
  );
}
