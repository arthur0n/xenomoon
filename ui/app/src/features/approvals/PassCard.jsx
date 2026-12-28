// The owner pass card (#173): a step refused by the framework's guards, to run once outside the
// flow's tools. It shows the refusal, the command word for word (pass-view.js: never the shortened
// permission view) and the full folder (drawn the same way). It needs no issue (#239): the project
// issue shows only when there is one. With no older issue found, the card shows the new framework
// issue's full title and text and a third button, "Run once and file an issue", or the server's
// reason there is no file button. #281: an open framework issue found shows its number, title and
// state and the exact line to add there, with "Run once and add to #N". A pass with no command
// only files: no refusal, command or folder rows, and the buttons "File" and "No". Words typed in
// the box count as no and go back to the orchestrator, sent by No or by Other (#288).
// #304: every button only selects (words select Other; Run once and File wait while words are
// typed); Send sends what the picked button sent before.
import { useState } from "react";
import { passIssue } from "../../../../lib/permission-buttons.js";
import { issueLabel } from "../../../../lib/issue-ref.js";
import { appStore } from "../../core/store.js";
import { answerApproval } from "./approval-actions.js";
import {
  OTHER_LABEL,
  OTHER_LINE,
  OTHER_MEANING,
  OTHER_PICK,
  canSend,
  choiceOnWords,
  choiceOpen,
  otherReply,
  pickChoice,
} from "./card-rules.js";
import { cardView } from "./card-view.js";
import CardFrame from "./CardFrame.jsx";
import { ChoiceButton, SendButton } from "./ChoiceSend.jsx";
import { commandPieces } from "./pass-view.js";

/** @typedef {import("../../core/state.js").Approval} Approval */
/** @typedef {{ number: number, title: string, state: string }} Older */
/** @typedef {{ number: number, line: string }} AddTo */

/** @param {unknown} v */
const str = (v) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

/** The older framework issue the server's search found, or null. @param {unknown} v
 * @returns {Older | null} */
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

/** The line the file button would add to the open issue found (`older`), or null.
 * @param {unknown} v @param {Older | null} older @returns {AddTo | null} */
function addToOf(v, older) {
  const o = /** @type {Record<string, unknown>} */ (v ?? {});
  return older && o.number === older.number && typeof o.line === "string"
    ? { number: older.number, line: o.line }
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

/** The facts list: the folder (with a command), the project issue, the older issue found.
 * @param {{ cwd: string | null, issue: number | string, older: Older | null }} props */
function Facts({ cwd, issue, older }) {
  if (cwd === null && !issue && !older) return null;
  return (
    <dl className="pass-facts">
      {cwd !== null ? (
        <>
          <dt>Folder</dt>
          <dd className="pass-folder">
            <Pieces text={cwd} />
          </dd>
        </>
      ) : null}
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
  );
}

/** What the file button posts, word for word: the new issue or the line to add.
 * @param {{ file: { title: string, body: string } | null, addTo: AddTo | null }} props */
function Posted({ file, addTo }) {
  if (addTo)
    return (
      <div className="pass-file">
        <div className="pass-file-title">Line to add to #{addTo.number}</div>
        <pre className="pass-file-body pass-add-line">{addTo.line}</pre>
      </div>
    );
  if (!file) return null;
  return (
    <div className="pass-file">
      <div className="pass-file-title">{file.title}</div>
      <pre className="pass-file-body">{file.body}</pre>
    </div>
  );
}

/** The file button's label: "File" with no command, else the run and what it posts.
 * @param {boolean} hasCommand @param {AddTo | null} addTo */
const fileLabel = (hasCommand, addTo) =>
  !hasCommand ? "File" : addTo ? `Run once and add to #${addTo.number}` : "Run once and file an issue"; // prettier-ignore

/** The note an answer leaves on the card. @param {boolean} yes @param {boolean} fileIt
 * @param {boolean} hasCommand @param {AddTo | null} addTo */
function noteOf(yes, fileIt, hasCommand, addTo) {
  if (!yes) return hasCommand ? "✕ No — not run" : "✕ No — not filed";
  if (!fileIt) return "✓ Approved — running once";
  const what = addTo ? `adding the line to #${addTo.number}` : "filing the issue";
  return hasCommand ? `✓ Approved — running once, then ${what}` : `✓ Approved — ${what}`;
}

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function PassCard({ approval, send }) {
  const [words, setWords] = useState("");
  const [pick, setPick] = useState(/** @type {string | null} */ (null));
  const input = /** @type {Record<string, unknown>} */ (approval.toolInput ?? {});
  const locked = cardView(approval).locked;
  const hasCommand = typeof input.command === "string";
  const older = olderOf(input.older);
  const addTo = addToOf(input.addTo, older);
  const file = older ? null : fileOf(input.file);
  const noFile = !addTo && !file && typeof input.noFile === "string" ? input.noFile : "";
  const said = words.trim();
  const answer = (/** @type {boolean} */ yes, fileIt = false) => {
    const payload = yes ? { allow: true, ...(fileIt ? { values: { file: true } } : {}) } : { allow: false, ...(said ? { values: { words: said } } : {}) }; // prettier-ignore
    answerApproval({ store: appStore, send }, approval, payload, noteOf(yes, fileIt, hasCommand, addTo), !yes); // prettier-ignore
  };
  // #304: Send sends what the picked button sent before; No keeps the typed words.
  const sendPick = () => {
    if (pick === "run") answer(true);
    else if (pick === "file") answer(true, true);
    else if (pick === "no") answer(false);
    // Other (#288): his words, a no; nothing runs and nothing is filed.
    else if (pick === OTHER_PICK) answerApproval({ store: appStore, send }, approval, otherReply(said), `✕ Other: ${said}`, true); // prettier-ignore
  };
  /** @param {string} choice @param {boolean} [yes] */
  const choose = (choice, yes = false) => {
    setPick((p) => pickChoice(p, choice, { words, yes }));
  };
  /** @param {string} choice @param {boolean} [yes] */
  const off = (choice, yes = false) => locked || !choiceOpen(choice, { words, yes });
  return (
    <CardFrame approval={approval} title={str(input.title)}>
      <div className="approval-body pass-card">
        {hasCommand ? (
          <>
            <div className="approval-reason">{str(input.refusal)}</div>
            <pre className="pass-command">
              <Pieces text={str(input.command)} />
            </pre>
          </>
        ) : null}
        <Facts
          cwd={hasCommand ? str(input.cwd) : null}
          issue={passIssue(input.issue)}
          older={older}
        />
        <Posted file={file} addTo={addTo} />
        {noFile ? <div className="pass-nofile">{noFile}</div> : null}
        <textarea
          className="pass-words"
          aria-label="Your words (they count as no)"
          placeholder="Or write what to do instead (counts as no)"
          value={words}
          disabled={locked}
          onChange={(e) => {
            const next = e.target.value;
            setWords(next);
            setPick((p) => choiceOnWords(p, next));
          }}
        />
        <div className="approval-actions">
          {hasCommand ? (
            <ChoiceButton
              selected={pick === "run"}
              disabled={off("run", true)}
              onPick={() => {
                choose("run", true);
              }}
            >
              Run once
            </ChoiceButton>
          ) : null}
          {file || addTo ? (
            <ChoiceButton
              className="pass-file-btn"
              selected={pick === "file"}
              disabled={off("file", true)}
              onPick={() => {
                choose("file", true);
              }}
            >
              {fileLabel(hasCommand, addTo)}
            </ChoiceButton>
          ) : null}
          <ChoiceButton
            className="pass-other"
            title={OTHER_MEANING}
            selected={pick === OTHER_PICK}
            disabled={off(OTHER_PICK)}
            onPick={() => {
              choose(OTHER_PICK);
            }}
          >
            {OTHER_LABEL}
          </ChoiceButton>
          <ChoiceButton
            className="ghost"
            selected={pick === "no"}
            disabled={locked}
            onPick={() => {
              choose("no");
            }}
          >
            No
          </ChoiceButton>
          <SendButton disabled={!canSend({ locked, pick, words })} onSend={sendPick} />
        </div>
        <div className="form-other-line">{OTHER_LINE}</div>
      </div>
    </CardFrame>
  );
}
