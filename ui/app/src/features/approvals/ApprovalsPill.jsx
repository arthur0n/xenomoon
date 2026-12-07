// The topbar pill "N waiting on you" (index.html:39-41), painted as approvals.js:26-32 does: the
// badge is the pending count and the button is hidden (display: none) while nothing is pending. A
// click scrolls the oldest pending card in the chat into view (approvals.js:231-236), found by the
// `data-approval-key` CardFrame puts on each card.
import { useStore } from "../../core/store.js";
import { pendingApprovals } from "./approval-actions.js";

export default function ApprovalsPill() {
  // Select the stored array itself: a selector returning a new array would change on every
  // snapshot and loop (zustand/esm/react.mjs:6-8 hands the selector to useSyncExternalStore).
  const approvals = useStore((s) => s.approvals);
  const pending = pendingApprovals(approvals);
  const onClick = () => {
    const oldest = pending[0];
    if (!oldest) return;
    const card = document.querySelector(`[data-approval-key="${CSS.escape(String(oldest.key))}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  return (
    <button
      className="approvals-pill"
      id="approvals-pill"
      style={pending.length ? undefined : { display: "none" }}
      onClick={onClick}
    >
      <span className="badge" id="pill-badge">
        {pending.length}
      </span>{" "}
      waiting on you
    </button>
  );
}
