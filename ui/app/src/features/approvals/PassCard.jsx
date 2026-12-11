// The owner pass card (#173): a step refused by the framework's guards, to run once outside the
// flow's tools. It shows the refusal, the command word for word (pass-view.js: never the shortened
// permission view), the full folder (drawn the same way), the project issue and the framework
// issue. Two buttons only: "Run it once" and "No". Words typed in the box count as no and go back
// to the orchestrator.
import { useState } from "react";
import { appStore } from "../../core/store.js";
import { answerApproval } from "./approval-actions.js";
import { cardView } from "./card-view.js";
import CardFrame from "./CardFrame.jsx";
import { commandPieces } from "./pass-view.js";

/** @typedef {import("../../core/state.js").Approval} Approval */

/** @param {unknown} v */
const str = (v) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** A text drawn word for word, its hidden characters as marked escapes (pass-view.js).
 * @param {{ text: string }} props */
function Pieces({ text }) {
  return commandPieces(text).map((p, i) =>
    p.escaped ? (
      <span key={i} className="pass-escape">
        {p.text}
      </span>
    ) : (
      p.text
    ),
  );
}

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function PassCard({ approval, send }) {
  const [words, setWords] = useState("");
  const input = /** @type {Record<string, unknown>} */ (approval.toolInput ?? {});
  const locked = cardView(approval).locked;
  const said = words.trim();
  const answer = (/** @type {boolean} */ yes) => {
    const payload = yes ? { allow: true } : { allow: false, ...(said ? { values: { words: said } } : {}) }; // prettier-ignore
    answerApproval({ store: appStore, send }, approval, payload, yes ? "✓ Approved — running once" : "✕ No — not run", !yes); // prettier-ignore
  };
  return (
    <CardFrame approval={approval} title={str(input.title)}>
      <div className="approval-body pass-card">
        <div className="approval-reason">{str(input.refusal)}</div>
        <pre className="pass-command">
          <Pieces text={str(input.command)} />
        </pre>
        <dl className="pass-facts">
          <dt>Folder</dt>
          <dd className="pass-folder">
            <Pieces text={str(input.cwd)} />
          </dd>
          <dt>Project issue</dt>
          <dd>#{str(input.issue)}</dd>
          <dt>Framework issue</dt>
          <dd>#{str(input.frameworkIssue)}</dd>
        </dl>
        <textarea
          className="pass-words"
          aria-label="Your words (they count as no)"
          placeholder="Or write what to do instead (counts as no)"
          value={words}
          disabled={locked}
          onChange={(e) => {
            setWords(e.target.value);
          }}
        />
        <div className="approval-actions">
          <button
            type="button"
            className="btn primary"
            disabled={locked || said !== ""}
            onClick={() => {
              answer(true);
            }}
          >
            Run it once
          </button>
          <button
            type="button"
            className="btn ghost"
            disabled={locked}
            onClick={() => {
              answer(false);
            }}
          >
            No
          </button>
        </div>
      </div>
    </CardFrame>
  );
}
