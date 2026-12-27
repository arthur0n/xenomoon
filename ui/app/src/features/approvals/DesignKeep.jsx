// The "Decisions to keep" block of the Design card (#76): each decision with its why and its
// audience label. The card's approve or change covers it with the design; it has no control.
// Nothing is drawn when the design carries no decision to keep. On a re-showing (#292) a decision
// changed or new since the owner's approval is marked "Changed".
import { ChangedMark } from "./DesignChanged.jsx";

/** @typedef {import("../../../../lib/types.js").DesignKeep} DesignKeep */

/** @param {{ keep: DesignKeep[] | undefined, changed?: number[] }} props */
export default function DesignKeep({ keep, changed }) {
  if (!keep?.length) return null;
  return (
    <div className="design-block design-keep">
      <div className="design-block-head">Decisions to keep</div>
      <div className="design-text muted">
        Approving the design also keeps these as records in the project library.
      </div>
      {keep.map((k, i) => (
        <div key={i} className="design-keep-entry">
          <div className="design-keep-sentence">
            <span className="design-badge" data-audience={k.audience}>
              {k.audience}
            </span>
            <span className="design-label">{k.sentence}</span>
            {changed?.includes(i) ? <ChangedMark /> : null}
          </div>
          <div className="design-text">{k.why}</div>
        </div>
      ))}
    </div>
  );
}
