// One approval card in the chat, picked by `approval.kind` (the owner pass's permission card by its
// tool name). All four kinds are built: permission,
// ask, form (FormCard) and design (DesignCard, which shows the "design" or the "findings" screen).
import AskCard from "./AskCard.jsx";
import DesignCard from "./DesignCard.jsx";
import FormCard from "./FormCard.jsx";
import PassCard from "./PassCard.jsx";
import PermissionCard from "./PermissionCard.jsx";
import { PASS_TOOL } from "../../../../lib/permission-buttons.js";

/** @typedef {import("../../core/state.js").Approval} Approval */

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function ApprovalCard({ approval, send }) {
  switch (approval.kind) {
    case "permission":
      // The owner pass (#173) has its own view: the command word for word, two buttons.
      return approval.toolName === PASS_TOOL ? (
        <PassCard approval={approval} send={send} />
      ) : (
        <PermissionCard approval={approval} send={send} />
      );
    case "ask":
      return <AskCard approval={approval} send={send} />;
    case "form":
      return <FormCard approval={approval} send={send} />;
    case "design":
      return <DesignCard approval={approval} send={send} />;
    default:
      return null;
  }
}
