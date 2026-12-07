// The permission card in the chat (approvals.js:98-139): the tool's verb pill + " waiting for your
// approval", the command line, the reason when the server gave one, and Allow once / Always / Deny.
// Each button answers through `answerApproval` (reply, then settle); a settled card disables them.
// The React state has no project dir yet, so paths are shown unshortened.
import { appStore } from "../../core/store.js";
import { answerApproval } from "./approval-actions.js";
import { permissionView } from "./card-rules.js";
import CardFrame from "./CardFrame.jsx";

/** @typedef {import("../../../../client/core/store.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").Reply} Reply */

/** @type {{ label: string, cls: string, payload: Reply, note: string, denied?: boolean }[]} */
const ACTIONS = [
  {
    label: "Allow once",
    cls: "btn primary",
    payload: { allow: true },
    note: "✓ Approved — running",
  },
  {
    label: "Always",
    cls: "btn",
    payload: { allow: true, always: true },
    note: "✓ Approved for this session",
  },
  {
    label: "Deny",
    cls: "btn ghost",
    payload: { allow: false },
    note: "✕ Denied — not run",
    denied: true,
  },
];

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function PermissionCard({ approval, send }) {
  const toolName = approval.toolName ?? "";
  const { cmd, kind } = permissionView(toolName, approval.toolInput, undefined);
  const title = (
    <>
      <span className={`verb-pill verb-${kind}`}>{toolName}</span> waiting for your approval
    </>
  );
  return (
    <CardFrame approval={approval} title={title}>
      <div className="approval-body">
        <div className="cmd">
          <span className="prompt">$ </span>
          {cmd}
        </div>
        {approval.reason ? <div className="approval-reason">{approval.reason}</div> : null}
        <div className="approval-actions">
          {ACTIONS.map((a) => (
            <button
              key={a.label}
              type="button"
              className={a.cls}
              disabled={Boolean(approval.settled)}
              onClick={() => {
                answerApproval({ store: appStore, send }, approval, a.payload, a.note, a.denied);
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </CardFrame>
  );
}
