// The permission card in the chat : the tool's verb pill + " waiting for your
// approval", the command line, the reason when the server gave one, and the buttons the server
// listed in the card's message (Allow once / Always / Deny; all three when it listed none), and
// Other with a words box (#288): words typed are a no, sent as `{ allow: false, values: { words } }`;
// the allow buttons wait while words are typed. #304: a click only selects (words select Other);
// Send answers through `answerApproval` (reply, then settle); a sending or settled card disables them (card-view.js).
// The command is shown without the project folder (from /api/state).
import { useState } from "react";
import { appStore } from "../../core/store.js";
import { usePathFolders } from "../../core/project-info.js";
import { answerApproval } from "./approval-actions.js";
import {
  OTHER_LABEL,
  OTHER_LINE,
  OTHER_MEANING,
  OTHER_PICK,
  canSend,
  choiceOnWords,
  choiceOpen,
  otherReply,
  permissionView,
  pickChoice,
} from "./card-rules.js";
import { cardView } from "./card-view.js";
import CardFrame from "./CardFrame.jsx";
import { ChoiceButton, SendButton } from "./ChoiceSend.jsx";

/** @typedef {import("../../core/state.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").Reply} Reply */

/** @typedef {import("../../../../lib/types.js").PermissionButton} PermissionButton */

/** @type {{ id: PermissionButton, label: string, cls: string, payload: Reply, note: string, denied?: boolean }[]} */
const ACTIONS = [
  {
    id: "once",
    label: "Allow once",
    cls: "",
    payload: { allow: true },
    note: "✓ Approved — running",
  },
  {
    id: "always",
    label: "Always",
    cls: "",
    payload: { allow: true, always: true },
    note: "✓ Approved for this session",
  },
  {
    id: "deny",
    label: "Deny",
    cls: "ghost",
    payload: { allow: false },
    note: "✕ Denied — not run",
    denied: true,
  },
];

/** The command line, the reason and the buttons: the chat card and the panel mini
 * (ApprovalMinis.jsx) both render this, so labels, payloads, notes and the command never differ.
 * @param {{ approval: Approval, send: (msg: object) => void, cmd: string, disabled?: boolean }} props */
export function PermissionParts({ approval, send, cmd, disabled }) {
  const [words, setWords] = useState("");
  const [pick, setPick] = useState(/** @type {string | null} */ (null));
  const { buttons } = approval;
  const actions = buttons ? ACTIONS.filter((a) => buttons.includes(a.id)) : ACTIONS;
  const said = words.trim();
  const locked = disabled === true;
  const sendPick = () => {
    const deps = { store: appStore, send };
    // Other (#288): his words, a no; nothing is approved or remembered.
    if (pick === OTHER_PICK) answerApproval(deps, approval, otherReply(said), `✕ Other: ${said}`, true); // prettier-ignore
    const a = actions.find((x) => x.id === pick);
    if (a) answerApproval(deps, approval, a.payload, a.note, a.denied);
  };
  /** @param {string} choice @param {boolean} [yes] */
  const choose = (choice, yes = false) => {
    setPick((p) => pickChoice(p, choice, { words, yes }));
  };
  return (
    <>
      <div className="cmd">
        <span className="prompt">$ </span>
        {cmd}
      </div>
      {approval.reason ? <div className="approval-reason">{approval.reason}</div> : null}
      <input
        type="text"
        className="cmd permission-words"
        aria-label="Your words (Other)"
        placeholder="or type your own answer… (Other: counts as no)"
        value={words}
        disabled={disabled}
        onChange={(e) => {
          const next = e.target.value;
          setWords(next);
          setPick((p) => choiceOnWords(p, next));
        }}
      />
      <div className="approval-actions">
        {actions.map((a) => {
          const yes = a.payload.allow === true;
          return (
            <ChoiceButton
              key={a.label}
              className={a.cls}
              selected={pick === a.id}
              disabled={locked || !choiceOpen(a.id, { words, yes })}
              onPick={() => {
                choose(a.id, yes);
              }}
            >
              {a.label}
            </ChoiceButton>
          );
        })}
        <ChoiceButton
          className="permission-other"
          title={OTHER_MEANING}
          selected={pick === OTHER_PICK}
          disabled={locked || !said}
          onPick={() => {
            choose(OTHER_PICK);
          }}
        >
          {OTHER_LABEL}
        </ChoiceButton>
        <SendButton disabled={!canSend({ locked, pick, words })} onSend={sendPick} />
      </div>
      <div className="form-other-line">{OTHER_LINE}</div>
    </>
  );
}

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function PermissionCard({ approval, send }) {
  const folders = usePathFolders();
  const toolName = approval.toolName ?? "";
  const { cmd, kind } = permissionView(toolName, approval.toolInput, folders);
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
