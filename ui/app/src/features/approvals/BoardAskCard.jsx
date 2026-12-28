// The chat card of a preset board question (#151): what card-rules.js cardParts gives (#230), the
// view the task panel draws too: the question, why it is asked now, the findings, the note, one
// button per option with its meaning written beside it (also its tooltip; on a wait card the pick
// is the flow move, #153), the Other choice (#288) and an own-answer field with its fixed line and
// "Answer": words typed are Other, sent by Other or by Answer. It answers with the board's own
// `task_update` (card-rules.js boardAnswerMsg) and settles from the `tasks` snapshot
// (boardAskSettled). After a send it waits disabled until the server's task changes
// (boardAskStamp), and the card is enabled again when the server refused the answer
// (`refusals`, from the page's `task_refused`, #164). Same frame classes as CardFrame.jsx, which is bound to
// an Approval, not a board task.
import { useState } from "react";
import AgentChip from "../../components/AgentChip.jsx";
import {
  OTHER_LABEL,
  OTHER_MEANING,
  answerShown,
  boardAnswerMsg,
  boardAskSettled,
  boardAskStamp,
  cardParts,
} from "./card-rules.js";

/** @typedef {import("../../../../lib/types.js").Task} Task */

/** The line of a settled card: its answer, or "Closed" when it closed with none (#296).
 * @param {Task} task @returns {string} */
const closedLine = (task) => {
  const shown = answerShown(task);
  return shown == null ? "Closed" : `✓ Answered: ${shown}`;
};

/** @param {{ task: Task, send: (msg: object) => void, refusals?: number }} props */
export default function BoardAskCard({ task, send, refusals = 0 }) {
  const [own, setOwn] = useState("");
  // The task's stamp when the last answer went out; null before any send.
  const [sentAt, setSentAt] = useState(/** @type {string | null} */ (null));
  const settled = boardAskSettled(task);
  const stamp = `${boardAskStamp(task)}#${refusals}`;
  const off = settled || sentAt === stamp;
  // The one view of a board question (#230), the same the task panel draws.
  const parts = cardParts(task);
  /** @param {{ label?: string, own?: string }} pick */
  const answer = (pick) => {
    const msg = boardAnswerMsg(task.id, pick);
    if (!msg || off) return;
    send(msg);
    setSentAt(stamp);
    if (msg.typed) setOwn("");
  };
  return (
    <div className={settled ? "card approval resolved" : "card approval"} data-task-id={task.id}>
      <div className="card-head">
        {task.agent ? (
          <>
            <AgentChip agent={task.agent} />{" "}
          </>
        ) : null}
        Question for you
      </div>
      <div className="approval-body">
        <div className="approval-mini-row">{parts.title}</div>
        {parts.why ? <div className="approval-mini-row board-ask-why">{parts.why}</div> : null}
        {parts.findings ? (
          // The Publish review's findings (#164): the whole text, line breaks kept, scrolled when long.
          <pre className="board-ask-findings">{parts.findings}</pre>
        ) : null}
        {parts.note ? <div className="approval-mini-row board-ask-note">{parts.note}</div> : null}
        {parts.options.map((o) => {
          const button = (
            <button
              key={o.label}
              type="button"
              className="btn"
              title={o.meaning || undefined}
              disabled={off}
              onClick={() => {
                answer({ label: o.label });
              }}
            >
              {o.label}
            </button>
          );
          return o.meaning ? (
            <div key={o.label} className="approval-mini-row wait-option">
              {button} <span className="wait-option-meaning">{o.meaning}</span>
            </div>
          ) : (
            button
          );
        })}
        <div className="approval-mini-row board-ask-other">
          {/* Other (#288): a pick like any button; it sends the words typed below. */}
          <button
            type="button"
            className="btn"
            title={OTHER_MEANING}
            disabled={off || !own.trim()}
            onClick={() => {
              answer({ own });
            }}
          >
            {OTHER_LABEL}
          </button>{" "}
          <span className="board-ask-other-meaning">{OTHER_MEANING}</span>
        </div>
        <input
          type="text"
          className="cmd"
          placeholder="or type your own answer…"
          value={own}
          disabled={off}
          onChange={(e) => {
            setOwn(e.target.value);
          }}
        />
        <div className="approval-mini-row board-ask-typed">{parts.typedLine}</div>
        <div className="approval-actions">
          <button
            type="button"
            className="btn primary"
            disabled={off || !own.trim()}
            onClick={() => {
              answer({ own });
            }}
          >
            Answer
          </button>
        </div>
      </div>
      <div className="approval-resolved">{settled ? closedLine(task) : ""}</div>
    </div>
  );
}
