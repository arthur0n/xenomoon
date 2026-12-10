// The "thinking…" row: `div.msg-thinking` with a pulsing dot and
// the status text (the slice's label, "thinking…" when empty). Nothing when the slice is inactive.
// The verb always shows; the detail is shortened with shortenPath and cut by the style: a path at
// its start (file name visible), a shell command or prose at its end (`data-cut="end"`).
import { usePathFolders } from "../../core/project-info.js";
import { shortenPath } from "../../core/paths.js";

/** @typedef {import("../../core/state.js").Thinking} ThinkingState */

/** @param {{ thinking: ThinkingState }} props */
export default function Thinking({ thinking }) {
  const folders = usePathFolders();
  if (!thinking.active) return null;
  const label = thinking.label || "thinking…";
  return (
    <div className="msg-thinking">
      <span className="thinking-dot" />
      <span className="thinking-status">
        {thinking.detail ? (
          <>
            <span className="thinking-verb">{`${label} ·\u00a0`}</span>
            <span className="thinking-detail" data-cut={thinking.endCut ? "end" : undefined}>
              <bdo>{shortenPath(thinking.detail, folders)}</bdo>
            </span>
          </>
        ) : (
          label
        )}
      </span>
    </div>
  );
}
