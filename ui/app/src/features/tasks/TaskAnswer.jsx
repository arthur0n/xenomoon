// The inline answer box of a question task: option buttons (a meaning shown under its button), a
// text box and Send; once the task has an answer, only "✓ <answer>" for the life of the row. The
// draft is this component's state, so it survives snapshots of the same task (rows are keyed by
// rowKey). `disabled`: an answer was sent from this row and is still latched (BoardRow,
// makeAnswerLatch). Under the box, the fixed line on what typed words do (#230, cardParts). `typed` tells a click on an option (false) from words typed in the box (true).
// The Other choice (#288) sends the box's words like Send: words typed are Other.
import { Fragment, useState } from "react";
import OptionTradeOff from "../../components/OptionTradeOff.jsx";
import { OTHER_LABEL, OTHER_MEANING } from "../approvals/card-rules.js";

/**
 * @param {{
 *   question: import("./tasks-view.js").QuestionView,
 *   onAnswer: (text: string, typed: boolean) => void,
 *   disabled?: boolean,
 * }} props
 */
export default function TaskAnswer({ question, onAnswer, disabled = false }) {
  const [draft, setDraft] = useState("");
  const [answered, setAnswered] = useState(question.answered);
  // The row swaps once and never goes back: a later snapshot without an answer keeps it.
  if (question.answered && !answered) setAnswered(question.answered);
  if (answered) {
    return (
      <div className="task-answer">
        <div className="task-answer-done">{answered}</div>
      </div>
    );
  }
  const { options } = question;
  return (
    <div className="task-answer">
      <div className="task-answer-options">
        {options.map((o, i) => {
          const button = (
            <button
              className="btn"
              disabled={disabled}
              onClick={() => {
                onAnswer(o.label, false);
              }}
            >
              {o.label}
            </button>
          );
          return o.meaning ? (
            <div key={i} className="task-answer-option">
              {button}
              <div className="task-note">{o.meaning}</div>
              <OptionTradeOff upside={o.upside} downside={o.downside} />
            </div>
          ) : (
            <Fragment key={i}>{button}</Fragment>
          );
        })}
        <div className="task-answer-other">
          {/* Other (#288): a pick like any button; it sends the words typed below. */}
          <button
            className="btn"
            disabled={disabled || !draft.trim()}
            onClick={() => {
              onAnswer(draft, true);
            }}
          >
            {OTHER_LABEL}
          </button>
          <div className="task-note">{OTHER_MEANING}</div>
        </div>
      </div>
      <div className="task-answer-row">
        <input
          className="task-answer-input"
          type="text"
          placeholder="Your answer…"
          value={draft}
          disabled={disabled}
          onChange={(e) => {
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") onAnswer(draft, true);
          }}
        />
        <button
          className="btn primary"
          disabled={disabled}
          onClick={() => {
            onAnswer(draft, true);
          }}
        >
          Send
        </button>
      </div>
      {question.typedLine ? <div className="task-note task-typed">{question.typedLine}</div> : null}
    </div>
  );
}
