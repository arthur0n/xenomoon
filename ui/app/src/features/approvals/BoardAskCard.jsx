// The chat card of a preset board question (#151): the question, one button per option (its
// meaning as the tooltip; on a wait card, #153, also written beside it: there the pick is the
// flow move, so what it keeps or cancels must be read before the click), an own-answer field and "Answer". It answers with the board's own
// `task_update` (card-rules.js boardAnswerMsg) and settles from the `tasks` snapshot
// (boardAskSettled). After a send it waits disabled until the server's task changes
// (boardAskStamp): typed words come back as `ownWords` on a still-open task, maybe with new
// options, and the card is enabled again; so it is when the server refused the answer
// (`refusals`, from the page's `task_refused`, #164). Same frame classes as CardFrame.jsx, which is bound to
// an Approval, not a board task.
import { useState } from "react";
import AgentChip from "../../components/AgentChip.jsx";
import {
  boardAnswerMsg,
  boardAskOptions,
  boardAskSettled,
  boardAskStamp,
  isWaitCard,
} from "./card-rules.js";

/** @typedef {import("../../../../lib/types.js").Task} Task */

/** @param {{ task: Task, send: (msg: object) => void, refusals?: number }} props */
export default function BoardAskCard({ task, send, refusals = 0 }) {
  const [own, setOwn] = useState("");
  // The task's stamp when the last answer went out; null before any send.
  const [sentAt, setSentAt] = useState(/** @type {string | null} */ (null));
  const settled = boardAskSettled(task);
  const stamp = `${boardAskStamp(task)}#${refusals}`;
  const off = settled || sentAt === stamp;
  const besides = isWaitCard(task);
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
        <div className="approval-mini-row">{task.title}</div>
        {task.findings ? (
          // The Publish review's findings (#164): the whole text, line breaks kept, scrolled when long.
          <pre className="board-ask-findings">{task.findings}</pre>
        ) : null}
        {task.ownWords && !settled ? (
          <div className="approval-mini-row">Your words, not recorded: {task.ownWords}</div>
        ) : null}
        {boardAskOptions(task).map((o) => {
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
          return besides && o.meaning ? (
            <div key={o.label} className="approval-mini-row wait-option">
              {button} <span className="wait-option-meaning">{o.meaning}</span>
            </div>
          ) : (
            button
          );
        })}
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
      <div className="approval-resolved">{settled ? `✓ Answered: ${task.answer ?? ""}` : ""}</div>
    </div>
  );
}
