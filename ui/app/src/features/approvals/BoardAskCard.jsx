// The chat card of a preset board question (#151): what card-rules.js cardParts gives (#230), the
// view the task panel draws too: the question, why it is asked now, the findings, the note, one
// button per option with its meaning written beside it and its upside and downside under it (also its tooltip; on a wait card the pick
// is the flow move, #153), the Other choice (#288) and an own-answer field with its fixed line and
// Send. #304: a click only selects (words typed select Other); Send sends the pick. It answers
// with the board's own `task_update` (card-rules.js boardAnswerMsg) and settles from the `tasks`
// snapshot (boardAskSettled). After a send it waits disabled until the server's task changes
// (boardAskStamp), and the card is enabled again, pick and words kept, when the server refused
// the answer (`refusals`, from the page's `task_refused`, #164). Same frame classes as
// CardFrame.jsx, which is bound to an Approval, not a board task. The task board's row
// (TaskAnswer.jsx) keeps sending on one click.
import { useState } from "react";
import AgentChip from "../../components/AgentChip.jsx";
import OptionTradeOff from "../../components/OptionTradeOff.jsx";
import {
  OTHER_LABEL,
  OTHER_MEANING,
  OTHER_PICK,
  answerShown,
  boardAnswerMsg,
  boardAskSettled,
  boardAskStamp,
  canSend,
  cardParts,
  choiceOnWords,
  choiceOpen,
  pickChoice,
} from "./card-rules.js";
import { ChoiceButton, SendButton } from "./ChoiceSend.jsx";

/** @typedef {import("../../../../lib/types.js").Task} Task */
/** The held pick: Other, an option's label with the options key it was picked from, or none.
 * @typedef {typeof OTHER_PICK | { label: string, key: string } | null} Held */

/** The line of a settled card: its answer, or "Closed" when it closed with none (#296).
 * @param {Task} task @returns {string} */
const closedLine = (task) => {
  const shown = answerShown(task);
  return shown == null ? "Closed" : `✓ Answered: ${shown}`;
};

/** @param {{ task: Task, send: (msg: object) => void, refusals?: number }} props */
export default function BoardAskCard({ task, send, refusals = 0 }) {
  const [own, setOwn] = useState("");
  // The picked choice (#304): Other, or an option's label with the options it was picked from.
  const [held, setHeld] = useState(/** @type {Held} */ (null));
  // The task's stamp when the last answer went out; null before any send.
  const [sentAt, setSentAt] = useState(/** @type {string | null} */ (null));
  const settled = boardAskSettled(task);
  const stamp = `${boardAskStamp(task)}#${refusals}`;
  const off = settled || sentAt === stamp;
  // The one view of a board question (#230), the same the task panel draws.
  const parts = cardParts(task);
  const optionsKey = JSON.stringify(parts.options);
  // A re-ask with other options drops an option pick; an unchanged refresh keeps it.
  const label = held && held !== OTHER_PICK && held.key === optionsKey ? held.label : null;
  const pick = held === OTHER_PICK ? OTHER_PICK : label === null ? null : `option:${label}`;
  // Send sends only the picked part; picks and words stay until the answer is taken (#304).
  const sendPick = () => {
    const msg = boardAnswerMsg(task.id, pick === OTHER_PICK ? { own } : { label: label ?? "" });
    if (!msg || off) return;
    send(msg);
    setSentAt(stamp);
  };
  /** The held pick for a pick id from the shared rules. @param {string | null} next */
  const hold = (next) => {
    if (next === pick) return;
    setHeld(next?.startsWith("option:") ? { label: next.slice(7), key: optionsKey } : next === OTHER_PICK ? OTHER_PICK : null); // prettier-ignore
  };
  // Typed words win over an option, as on the question card (AskCard: own answer over picks):
  // an option counts as a yes for pickChoice, refused while words are typed (#288).
  /** @param {string} choice */
  const choose = (choice) => {
    hold(pickChoice(pick, choice, { words: own, yes: choice !== OTHER_PICK }));
  };
  /** @param {string} words */
  const onWords = (words) => {
    setOwn(words);
    hold(choiceOnWords(pick, words));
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
            <ChoiceButton
              key={o.label}
              title={o.meaning || undefined}
              selected={label === o.label}
              disabled={off || !choiceOpen(`option:${o.label}`, { words: own, yes: true })}
              onPick={() => {
                choose(`option:${o.label}`);
              }}
            >
              {o.label}
            </ChoiceButton>
          );
          return o.meaning ? (
            <div key={o.label} className="approval-mini-row wait-option">
              {button}
              <div className="wait-option-text">
                <span className="wait-option-meaning">{o.meaning}</span>
                <OptionTradeOff upside={o.upside} downside={o.downside} />
              </div>
            </div>
          ) : (
            button
          );
        })}
        <div className="approval-mini-row board-ask-other">
          {/* Other (#288): a pick like any button; Send sends the words typed below. */}
          <ChoiceButton
            title={OTHER_MEANING}
            selected={pick === OTHER_PICK}
            disabled={off || !choiceOpen(OTHER_PICK, { words: own })}
            onPick={() => {
              choose(OTHER_PICK);
            }}
          >
            {OTHER_LABEL}
          </ChoiceButton>{" "}
          <span className="board-ask-other-meaning">{OTHER_MEANING}</span>
        </div>
        <input
          type="text"
          className="cmd"
          placeholder="or type your own answer…"
          value={own}
          disabled={off}
          onChange={(e) => {
            onWords(e.target.value);
          }}
        />
        <div className="approval-mini-row board-ask-typed">{parts.typedLine}</div>
        <div className="approval-actions">
          <SendButton
            disabled={off || !canSend({ locked: false, pick, words: own })}
            onSend={sendPick}
          />
        </div>
      </div>
      <div className="approval-resolved">{settled ? closedLine(task) : ""}</div>
    </div>
  );
}
