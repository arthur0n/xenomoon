// The Promote pane's list, `div#promotions-list` + `div#promotions-empty`. Rules: ./project-view.js.
// Rows are keyed by id AND status; "Promote now" resets on every snapshot. A lesson (#147) shows its
// last failure under the row and, once promoted, stays listed with its pull request link.
import { useMemo, useState } from "react";
import { useStore } from "../../core/store.js";
import { decideMessage, livePromotions, promoRow, runMessage, showEmpty } from "./project-view.js";

/** @typedef {import("../../../../lib/types.js").Promotion} Promotion */
/** @typedef {(msg: object) => void} Send */

/** "Promote now": disables itself and shows "promoting…" once clicked, until the next snapshot
 * (each snapshot brings new row objects; a failed run comes back still "approved").
 * @param {{ p: Promotion, send: Send }} props */
function RunButton({ p, send }) {
  const [clicked, setClicked] = useState(/** @type {Promotion | null} */ (null));
  const running = clicked === p;
  return (
    <button
      className="btn primary"
      title="Move it into the framework plugin now"
      disabled={running}
      onClick={() => {
        setClicked(p);
        send(runMessage(p.id));
      }}
    >
      {running ? "promoting…" : "Promote now"}
    </button>
  );
}

/** @param {{ p: Promotion, send: Send }} props */
function PromoRow({ p, send }) {
  const r = promoRow(p);
  return (
    <div className={r.className}>
      <div className="promo-head">
        <span className="promo-kind">{r.kind}</span>
        <span className="promo-name">{r.name}</span>
      </div>
      {r.reason ? <div className="promo-reason">{r.reason}</div> : null}
      <div className="promo-status">{r.statusText}</div>
      {p.error ? <div className="promo-error">{p.error}</div> : null}
      {p.pr ? (
        <a className="promo-pr" href={p.pr} target="_blank" rel="noreferrer">
          pull request
        </a>
      ) : null}
      {r.action === "decide" ? (
        <div className="promo-actions">
          <button
            className="btn primary"
            onClick={() => {
              send(decideMessage(p.id, "approved"));
            }}
          >
            Promote
          </button>
          <button
            className="btn ghost"
            onClick={() => {
              send(decideMessage(p.id, "rejected"));
            }}
          >
            Keep local
          </button>
        </div>
      ) : null}
      {r.action === "run" ? (
        <div className="promo-actions">
          <RunButton p={p} send={send} />
        </div>
      ) : null}
    </div>
  );
}

/** @param {{ send: Send }} props */
export default function PromotionsPane({ send }) {
  const items = useStore((s) => s.promotions);
  const live = useMemo(() => livePromotions(items), [items]);
  const shown = useMemo(
    () => items.filter((p) => live.includes(p) || (p.status === "promoted" && p.pr)),
    [items, live],
  );
  return (
    <>
      <div id="promotions-list">
        {shown.map((p) => (
          <PromoRow key={`${p.id}:${p.status}`} p={p} send={send} />
        ))}
      </div>
      <div
        className="tree-empty"
        id="promotions-empty"
        style={showEmpty(live) ? undefined : { display: "none" }}
      >
        nothing waiting to promote
      </div>
    </>
  );
}
