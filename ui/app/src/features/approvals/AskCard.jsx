// The ask card in the chat (approvals.js:152-212): per question its text, one button per option
// and an own-answer field, then "Answer". Picks and own answers are the card's draft state; the
// reply goes through `answerApproval` (reply, then settle); a settled card disables every control.
import { Fragment, useState } from "react";
import { appStore } from "../../core/store.js";
import { answerApproval } from "./approval-actions.js";
import { askAnswers, optionLabel, toggleAskPick } from "./card-rules.js";
import CardFrame from "./CardFrame.jsx";

/** @typedef {import("../../../../client/core/store.js").Approval} Approval */

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function AskCard({ approval, send }) {
  const questions = approval.questions ?? [];
  const [picks, setPicks] = useState(/** @type {string[][]} */ ([]));
  const [own, setOwn] = useState(/** @type {string[]} */ ([]));
  const settled = Boolean(approval.settled);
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
                <button
                  key={oi}
                  type="button"
                  className={(picks[qi] ?? []).includes(label) ? "btn primary" : "btn"}
                  title={title}
                  disabled={settled}
                  onClick={() => {
                    setPicks((p) => toggleAskPick(p, questions, qi, label));
                  }}
                >
                  {label}
                </button>
              );
            })}
            <input
              type="text"
              className="cmd"
              placeholder="or type your own answer…"
              value={own[qi] ?? ""}
              disabled={settled}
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
          <button
            type="button"
            className="btn primary"
            disabled={settled}
            onClick={() => {
              const payload = { answers: askAnswers(questions, picks, own) };
              answerApproval({ store: appStore, send }, approval, payload, "✓ Answered");
            }}
          >
            Answer
          </button>
        </div>
      </div>
    </CardFrame>
  );
}
