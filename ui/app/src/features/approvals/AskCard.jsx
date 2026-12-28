// The ask card in the chat: per question its text, one button per option
// and an own-answer field, then Send (#304: a click on an option only selects it). Picks and own
// answers are the card's draft state; the reply goes through `answerApproval` (reply, then settle);
// a sending or settled card disables every control (card-view.js).
import { Fragment, useState } from "react";
import { appStore } from "../../core/store.js";
import { answerApproval } from "./approval-actions.js";
import { askAnswers, canSend, optionLabel, toggleAskPick } from "./card-rules.js";
import { ChoiceButton, SendButton } from "./ChoiceSend.jsx";
import { cardView } from "./card-view.js";
import CardFrame from "./CardFrame.jsx";

/** @typedef {import("../../core/state.js").Approval} Approval */

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function AskCard({ approval, send }) {
  const questions = approval.questions ?? [];
  const [picks, setPicks] = useState(/** @type {string[][]} */ ([]));
  const [own, setOwn] = useState(/** @type {string[]} */ ([]));
  const locked = cardView(approval).locked;
  return (
    <CardFrame approval={approval} title="Question for you">
      <div className="approval-body">
        {questions.map((q, qi) => (
          <Fragment key={qi}>
            <div className="approval-mini-row">{q.question}</div>
            {(q.options ?? []).map((opt, oi) => {
              const label = optionLabel(opt);
              const title =
                typeof opt === "object" && opt.description ? opt.description : undefined;
              return (
                <ChoiceButton
                  key={oi}
                  selected={(picks[qi] ?? []).includes(label)}
                  title={title}
                  disabled={locked}
                  onPick={() => {
                    setPicks((p) => toggleAskPick(p, questions, qi, label));
                  }}
                >
                  {label}
                </ChoiceButton>
              );
            })}
            <input
              type="text"
              className="cmd"
              placeholder="or type your own answer…"
              value={own[qi] ?? ""}
              disabled={locked}
              onChange={(e) => {
                const value = e.target.value;
                setOwn((o) => {
                  const next = [...o];
                  next[qi] = value;
                  return next;
                });
              }}
            />
          </Fragment>
        ))}
        <div className="approval-actions">
          <SendButton
            disabled={!canSend({ locked, pick: null, emptyOk: true })}
            onSend={() => {
              const payload = { answers: askAnswers(questions, picks, own) };
              answerApproval({ store: appStore, send }, approval, payload, "✓ Answered");
            }}
          />
        </div>
      </div>
    </CardFrame>
  );
}
