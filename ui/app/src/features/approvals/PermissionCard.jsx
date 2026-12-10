// The permission card in the chat : the tool's verb pill + " waiting for your
// approval", the command line, the reason when the server gave one, and Allow once / Always / Deny.
// Each button answers through `answerApproval` (reply, then settle); a sending or settled card disables them (card-view.js).
// The command is shown without the project folder (from /api/state).
import { appStore } from "../../core/store.js";
import { useProjectDir } from "../../core/project-info.js";
import { answerApproval } from "./approval-actions.js";
import { permissionView } from "./card-rules.js";
import { cardView } from "./card-view.js";
import CardFrame from "./CardFrame.jsx";

/** @typedef {import("../../core/state.js").Approval} Approval */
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

/** The command line, the reason and the three buttons: the chat card and the panel mini
 * (ApprovalMinis.jsx) both render this, so labels, payloads, notes and the command never differ.
 * @param {{ approval: Approval, send: (msg: object) => void, cmd: string, disabled?: boolean }} props */
export function PermissionParts({ approval, send, cmd, disabled }) {
  return (
    <>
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
            disabled={disabled}
            onClick={() => {
              answerApproval({ store: appStore, send }, approval, a.payload, a.note, a.denied);
            }}
          >
            {a.label}
          </button>
        ))}
      </div>
    </>
  );
}

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function PermissionCard({ approval, send }) {
  const projectDir = useProjectDir();
  const toolName = approval.toolName ?? "";
  const { cmd, kind } = permissionView(toolName, approval.toolInput, projectDir);
  const title = (
    <>
      <span className={`verb-pill verb-${kind}`}>{toolName}</span> waiting for your approval
    </>
  );
  return (
    <CardFrame approval={approval} title={title}>
      <div className="approval-body">
        <PermissionParts
          approval={approval}
          send={send}
          cmd={cmd}
          disabled={cardView(approval).locked}
        />
      </div>
    </CardFrame>
  );
}
