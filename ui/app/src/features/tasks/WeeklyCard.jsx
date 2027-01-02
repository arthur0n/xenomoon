// The weekly card's answer box (#326): one tick box per finding with the title of the issue it would
// make (number, run day, severity: nothing of the finding's text), and one button, "File N issues"
// or "Close, file nothing". A finding already filed shows its issue instead of a box. Once the
// button was pressed (the card has an answer), only "✓ <answer>". While there are boxes to tick, one
// fixed upside and downside of ticking stand above the list (#350): never a text per finding.
import { useState } from "react";
import OptionTradeOff from "../../components/OptionTradeOff.jsx";
import { fileAnswer, fileLabel, findingId, findingTitle, CLOSE_LABEL, NO_FINDINGS_REPO } from "../../../../lib/weekly-card.js"; // prettier-ignore

/** What ticking a finding gives and costs: general, a finding's own text is private. */
export const TICK_TRADE_OFF = Object.freeze({
  upside: "A ticked finding becomes an issue, so it is tracked until it is fixed.",
  downside: "Each one is one more open issue that somebody must work through.",
});

/**
 * @param {{
 *   weekly: import("../../../../lib/types.js").WeeklyRecord,
 *   answer?: string,
 *   onAnswer: (text: string, typed: boolean) => void,
 *   disabled?: boolean,
 * }} props
 */
export default function WeeklyCard({ weekly, answer, onAnswer, disabled = false }) {
  const [ticked, setTicked] = useState(/** @type {string[]} */ ([]));
  const filed = weekly.filed ?? {};
  // Its issues would go to a public repo: no tick boxes, only "Close, file nothing".
  const closeOnly = weekly.noFindingsRepo === true;
  const order = weekly.findings.map(findingId);
  const canTick = answer == null && !closeOnly && order.some((id) => filed[id] === undefined);
  /** A finding is its kind and its number or name (findingId). @param {string} id */
  const toggle = (id) => {
    setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : order.filter((x) => x === id || t.includes(x)))); // prettier-ignore
  };
  return (
    <div className="task-answer weekly-card">
      {canTick ? <OptionTradeOff {...TICK_TRADE_OFF} /> : null}
      <ul className="weekly-findings">
        {weekly.findings.map((f) => {
          const id = findingId(f);
          const issue = filed[id];
          return (
            <li key={id}>
              <label>
                {issue === undefined ? (
                  closeOnly ? null : (
                    <input
                      type="checkbox"
                      checked={ticked.includes(id)}
                      disabled={disabled || answer != null}
                      onChange={() => {
                        toggle(id);
                      }}
                    />
                  )
                ) : (
                  <span className="weekly-filed">{`${weekly.filedIn ?? ""}#${String(issue)}`}</span>
                )}{" "}
                {findingTitle(weekly.run, f)}
              </label>
            </li>
          );
        })}
      </ul>
      {closeOnly && answer == null ? <p className="weekly-no-repo">{NO_FINDINGS_REPO}</p> : null}
      {answer != null ? (
        <div className="task-answer-done">{answer}</div>
      ) : (
        <button
          className="btn primary"
          disabled={disabled}
          onClick={() => {
            onAnswer(fileAnswer(ticked), false);
          }}
        >
          {ticked.length ? fileLabel(ticked.length) : CLOSE_LABEL}
        </button>
      )}
    </div>
  );
}
