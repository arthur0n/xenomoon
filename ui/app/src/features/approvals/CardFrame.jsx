// The frame every chat card shares:
// `div.card.approval` (+ `resolved` once settled, `sending` / `refused` while its reply is out or
// was not applied) > `div.card-head` (agent chip, a space, the title), the body, and
// `div.approval-resolved` with the card's note from `cardView` (red when denied or refused). The
// card body disables its own controls from `cardView(approval).locked`.
import AgentChip from "../../components/AgentChip.jsx";
import { cardView } from "./card-view.js";

/** @typedef {import("../../core/state.js").Approval} Approval */

/** @param {{ approval: Approval, title: import("react").ReactNode, children?: import("react").ReactNode }} props */
export default function CardFrame({ approval, title, children = null }) {
  const { agent } = approval;
  const view = cardView(approval);
  const chip = agent && agent !== "main";
  return (
    <div
      className={
        view.state === "settled" ? "card approval resolved" : `card approval ${view.state}`
      }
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
      <div className="approval-resolved" style={view.denied ? { color: "var(--red)" } : undefined}>
        {view.note}
      </div>
    </div>
  );
}
