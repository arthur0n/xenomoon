// The right panel's mini cards, one per pending approval (approvals.js:141-149, 214-227 and
// form.js:145-156). A permission mini answers like the chat card (both read the same store
// approval, so either settles both); ask, form and design minis point at their chat card. A settled
// approval drops out of the list, as `settle` removes the old mini (approvals.js:74).
import AgentChip from "../../components/AgentChip.jsx";
import { useStore } from "../../core/store.js";
import { useProjectDir } from "../../core/project-info.js";
import { pendingApprovals } from "./approval-actions.js";
import { miniText, permissionView } from "./card-rules.js";
import { PermissionParts } from "./PermissionCard.jsx";

/** @typedef {import("../../../../client/core/store.js").Approval} Approval */
/** @typedef {(msg: object) => void} Send */

/** The mini row's head: the agent chip and a space, when an agent other than main raised it.
 * @param {{ agent?: string }} props */
function Chip({ agent }) {
  if (!agent || agent === "main") return null;
  return (
    <>
      <AgentChip agent={agent} />{" "}
    </>
  );
}

/** @param {{ approval: Approval, send: Send }} props */
function PermissionMini({ approval, send }) {
  const projectDir = useProjectDir();
  const toolName = approval.toolName ?? "";
  const { cmd, kind } = permissionView(toolName, approval.toolInput, projectDir);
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
    a.kind === "permission" ? (
      <PermissionMini key={a.key} approval={a} send={send} />
    ) : (
      <PointerMini key={a.key} approval={a} />
    ),
  );
}
