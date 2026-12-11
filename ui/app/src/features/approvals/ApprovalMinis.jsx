// The right panel's mini cards, one per pending approval. A permission mini answers like the chat
// card (both read the same store approval, so either settles both); ask, form and design minis point
// at their chat card. A settled approval drops out of the list, as `settle` removes the old mini.
import AgentChip from "../../components/AgentChip.jsx";
import { useStore } from "../../core/store.js";
import { usePathFolders } from "../../core/project-info.js";
import { pendingApprovals } from "./approval-actions.js";
import { miniText, permissionView } from "./card-rules.js";
import { PermissionParts } from "./PermissionCard.jsx";
import { PASS_TOOL } from "../../../../lib/permission-buttons.js";

/** @typedef {import("../../core/state.js").Approval} Approval */
/** @typedef {(msg: object) => void} Send */

/** The mini row's head: the chip of the agent that raised it ("main" included) and a space.
 * @param {{ agent?: string }} props */
function Chip({ agent }) {
  if (!agent) return null;
  return (
    <>
      <AgentChip agent={agent} />{" "}
    </>
  );
}

/** @param {{ approval: Approval, send: Send }} props */
function PermissionMini({ approval, send }) {
  const folders = usePathFolders();
  const toolName = approval.toolName ?? "";
  const { cmd, kind } = permissionView(toolName, approval.toolInput, folders);
  return (
    <div className="approval-mini">
      <div className="approval-mini-row">
        <Chip agent={approval.agent} />
        <span className={`verb-pill verb-${kind}`}>{toolName}</span>
      </div>
      <PermissionParts approval={approval} send={send} cmd={cmd} />
    </div>
  );
}

/** Ask, form and design: the text and a button that scrolls the chat card into view.
 * @param {{ approval: Approval }} props */
function PointerMini({ approval }) {
  const onClick = () => {
    const card = document.querySelector(`[data-approval-key="${CSS.escape(approval.key)}"]`);
    card?.scrollIntoView({ behavior: "smooth", block: "center" });
  };
  return (
    <div className="approval-mini">
      <div className="approval-mini-row">
        <Chip agent={approval.agent} />
        {miniText(approval)}
      </div>
      <button type="button" className="btn" onClick={onClick}>
        {approval.kind === "ask" ? "Answer in chat →" : "Fill in chat →"}
      </button>
    </div>
  );
}

/** @param {{ send: Send }} props */
export default function ApprovalMinis({ send }) {
  // The stored array itself: a new array from the selector would loop (see ApprovalsPill.jsx).
  const approvals = useStore((s) => s.approvals);
  return pendingApprovals(approvals).map((a) =>
    // The owner pass is answered on its chat card only: its command is never shortened here.
    a.kind === "permission" && a.toolName !== PASS_TOOL ? (
      <PermissionMini key={a.key} approval={a} send={send} />
    ) : (
      <PointerMini key={a.key} approval={a} />
    ),
  );
}
