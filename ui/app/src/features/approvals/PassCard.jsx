// The owner pass card (#173): a step refused by the framework's guards, to run once outside the
// flow's tools. It shows the refusal, the command word for word (pass-view.js: never the shortened
// permission view) and the full folder (drawn the same way). It needs no issue (#239): the project
// issue shows only when there is one, and an older framework issue the search found shows its
// number, title and state, and then two buttons only: "Run once" and "No". With none found, the
// card shows the new framework issue's full title and text and a third button, "Run once and file
// an issue", or the server's reason there is no file button. Words typed in the box count as no
// and go back to the orchestrator.
import { useState } from "react";
import { passIssue } from "../../../../lib/permission-buttons.js";
import { issueLabel } from "../../../../lib/issue-ref.js";
import { appStore } from "../../core/store.js";
import { answerApproval } from "./approval-actions.js";
import { cardView } from "./card-view.js";
import CardFrame from "./CardFrame.jsx";
import { commandPieces } from "./pass-view.js";

/** @typedef {import("../../core/state.js").Approval} Approval */

/** @param {unknown} v */
const str = (v) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** The older framework issue the server's search found, or null. @param {unknown} v
 * @returns {{ number: number, title: string, state: string } | null} */
function olderOf(v) {
  const o = /** @type {Record<string, unknown>} */ (v ?? {});
  return typeof o.number === "number" &&
    passIssue(o.number) &&
    typeof o.title === "string" &&
    typeof o.state === "string"
    ? { number: /** @type {number} */ (o.number), title: o.title, state: o.state }
    : null;
}

/** The framework issue the file button would file, word for word, or null. @param {unknown} v
 * @returns {{ title: string, body: string } | null} */
function fileOf(v) {
  const o = /** @type {Record<string, unknown>} */ (v ?? {});
  return typeof o.title === "string" && typeof o.body === "string"
    ? { title: o.title, body: o.body }
    : null;
}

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
  const issue = passIssue(input.issue);
  const older = olderOf(input.older);
  const file = older ? null : fileOf(input.file);
  const noFile = !older && !file && typeof input.noFile === "string" ? input.noFile : "";
  const said = words.trim();
  const answer = (/** @type {boolean} */ yes, fileIt = false) => {
    const payload = yes ? { allow: true, ...(fileIt ? { values: { file: true } } : {}) } : { allow: false, ...(said ? { values: { words: said } } : {}) }; // prettier-ignore
    const note = fileIt ? "✓ Approved — running once, then filing the issue" : yes ? "✓ Approved — running once" : "✕ No — not run"; // prettier-ignore
    answerApproval({ store: appStore, send }, approval, payload, note, !yes);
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
          {issue ? (
            <>
              <dt>Project issue</dt>
              <dd>{issueLabel(issue)}</dd>
            </>
          ) : null}
          {older ? (
            <>
              <dt>Older issue</dt>
              <dd className="pass-older">
                #{older.number} {older.title} ({older.state})
              </dd>
            </>
          ) : null}
        </dl>
        {file ? (
          <div className="pass-file">
            <div className="pass-file-title">{file.title}</div>
            <pre className="pass-file-body">{file.body}</pre>
          </div>
        ) : null}
        {noFile ? <div className="pass-nofile">{noFile}</div> : null}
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
            Run once
          </button>
          {file ? (
            <button
              type="button"
              className="btn pass-file-btn"
              disabled={locked || said !== ""}
              onClick={() => {
                answer(true, true);
              }}
            >
              Run once and file an issue
            </button>
          ) : null}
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
