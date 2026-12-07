// The frame every chat card shares (form.js:137-143 `mountCard`, settled as approvals.js:70-87):
// `div.card.approval` (+ `resolved` once settled) > `div.card-head` (agent chip, a space, the title),
// the body, and `div.approval-resolved` with the settle note (red when denied). The card body
// disables its own controls from `approval.settled`.
import AgentChip from "../../components/AgentChip.jsx";

/** @typedef {import("../../../../client/core/store.js").Approval} Approval */

/** @param {{ approval: Approval, title: import("react").ReactNode, children?: import("react").ReactNode }} props */
export default function CardFrame({ approval, title, children = null }) {
  const { agent, settled } = approval;
  const chip = agent && agent !== "main";
  return (
    <div
      className={settled ? "card approval resolved" : "card approval"}
      data-approval-key={approval.key}
    >
      <div className="card-head">
        {chip ? (
          <>
            <AgentChip agent={agent} />{" "}
          </>
        ) : null}
        {title}
      </div>
      {children}
      <div
        className="approval-resolved"
        style={settled?.denied ? { color: "var(--red)" } : undefined}
      >
        {settled?.note ?? ""}
      </div>
    </div>
  );
}
