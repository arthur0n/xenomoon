// The parts of the Design card that show a re-showing over an approved Design (#292): a slice
// approved before, folded with no buttons (its text opens on a click); the slices and the
// decisions to keep the rewrite removed. DesignCard.jsx draws them, with the one changed-lines answer.
import { togetherOf, togetherWords } from "../../../../lib/issue-texts.js";

/** @typedef {{ n: number, title: string, text: string, together?: number[] }} Slice */

/** The "Changed" mark of a line, a decision or the changed-lines block. */
export const ChangedMark = () => (
  <span className="design-badge" data-mark="changed">
    Changed
  </span>
);

/** A slice approved before: folded, marked, no answer. @param {{ s: Slice, many: boolean }} props */
export function FoldedSlice({ s, many }) {
  const mark = togetherWords(togetherOf(s));
  return (
    <details className="design-block design-folded">
      <summary className="design-block-head">
        {many ? `${s.n}. ${s.title}` : s.title}{" "}
        <span className="design-badge" data-mark="approved">
          Approved before
        </span>
      </summary>
      <div className="design-text">{s.text}</div>
      {mark ? <div className="design-text muted">{mark}</div> : null}
    </details>
  );
}

/** The slices and the decisions to keep the rewrite removed, each block only when it has some.
 * @param {{ removed: Array<{ n: number, title: string }> | undefined, removedKeep: string[] | undefined }} props */
export function RemovedParts({ removed, removedKeep }) {
  return (
    <>
      {removed?.length ? (
        <div className="design-block design-removed">
          <div className="design-block-head">Removed slices</div>
          {removed.map((r) => (
            <div key={r.n} className="design-text">{`${r.n}. ${r.title}`}</div>
          ))}
        </div>
      ) : null}
      {removedKeep?.length ? (
        <div className="design-block design-removed-keep">
          <div className="design-block-head">Removed decisions to keep</div>
          {removedKeep.map((name) => (
            <div key={name} className="design-text">
              {name}
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}
