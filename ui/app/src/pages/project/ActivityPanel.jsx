// The project page's right panel, `aside.activity` of ui/index.html:286-315: the approvals frame
// (index.html:287-294) with its pending count, minis and empty line (approvals.js:26-32 paints them),
// then the activity head, log and foot. Shown or hidden by the body class `hide-activity` (usePanels).
import { useStore } from "../../core/store.js";
import ActivityLog from "../../features/activity/ActivityLog.jsx";
import ApprovalMinis from "../../features/approvals/ApprovalMinis.jsx";
import { pendingApprovals } from "../../features/approvals/approval-actions.js";

/** @param {{ send: (msg: object) => void }} props - `send`: the socket send for the minis */
export default function ActivityPanel({ send }) {
  // The stored array itself; the count is derived here (a new array from a selector would loop).
  const approvals = useStore((s) => s.approvals);
  const n = pendingApprovals(approvals).length;
  return (
    <aside className="activity">
      <div className="approvals-panel">
        <div className="side-head">
          <span className="side-label">Questions &amp; approvals</span>
          <span className="badge" id="approvals-badge">
            {n}
          </span>
        </div>
        <div id="approvals-list">
          <ApprovalMinis send={send} />
        </div>
        <div
          className="tree-empty"
          id="approvals-empty"
          style={n ? { display: "none" } : undefined}
        >
          nothing needs your hand
        </div>
      </div>
      <ActivityLog />
    </aside>
  );
}
