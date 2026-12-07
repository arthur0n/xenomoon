// One approval card in the chat, picked by `approval.kind`. All four kinds are built: permission,
// ask, form (FormCard) and design (DesignCard, which shows the "design" or the "findings" screen).
import AskCard from "./AskCard.jsx";
import DesignCard from "./DesignCard.jsx";
import FormCard from "./FormCard.jsx";
import PermissionCard from "./PermissionCard.jsx";

/** @typedef {import("../../../../client/core/store.js").Approval} Approval */

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function ApprovalCard({ approval, send }) {
  switch (approval.kind) {
    case "permission":
      return <PermissionCard approval={approval} send={send} />;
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
