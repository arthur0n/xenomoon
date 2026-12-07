// The composer zone of the old page (index.html:226-281), text only: the quick-fill chips, the input
// box that grows to 120 px, the send button that reads "Queue Message" while busy, and the hint.
// Not here yet: pasted images (#composer-attachments), dictation (#mic-btn, #mic-hint) and the
// transcript chip (#transcript-open). The rules live in composer-send.js.
import { useEffect, useRef } from "react";
import { appStore, useStore } from "../../core/store.js";
import { grownHeight, isSendKey, sendClass, sendComposer, sendLabel } from "./composer-send.js";
import { applyRequest, onComposerRequest } from "./composer-text.js";

/** The quick chips: label and the text they put in the box (index.html:229-246). */
const CHIPS = [
  {
    label: "report a bug",
    fill: "I hit a bug: <describe it> — turn it into a clean, triage-ready issue",
  },
  { label: "analyze issue", fill: "triage the next open untriaged issue" },
  { label: "build & verify", fill: "run the project's build and checks, then report the results" },
  { label: "project state", fill: "what is the current state of the project?" },
];

/** @param {HTMLTextAreaElement} box - re-measure and grow (composer.js:15-18) */
function autoGrow(box) {
  box.style.height = "auto";
  box.style.height = `${grownHeight(box.scrollHeight)}px`;
}

/** Put a request's text in the box, grow it and focus it, as dom.js:32-49 do.
 * @param {HTMLTextAreaElement | null} box @param {import("./composer-text.js").ComposerRequest} req */
function applyTo(box, req) {
  if (!box) return;
  box.value = applyRequest(box.value, req);
  autoGrow(box);
  box.focus();
}

/** @param {{ send: (msg: object) => void, store?: import("../../core/store.js").AppStore }} props */
export default function Composer({ send, store = appStore }) {
  const busy = useStore((s) => s.busy, store);
  /** @type {import("react").RefObject<HTMLTextAreaElement | null>} */
  const boxRef = useRef(null);

  const sendNow = () => {
    const box = boxRef.current;
    if (!box || !sendComposer(box.value, { store, send })) return;
    box.value = "";
    autoGrow(box);
  };

  // Requests from other features (fillComposer / appendToComposer); StrictMode-safe: the channel
  // keeps one listener and drains its queue once.
  useEffect(
    () =>
      onComposerRequest((req) => {
        applyTo(boxRef.current, req);
      }),
    [],
  );

  return (
    <div className="composer-zone">
      <div className="composer-inner">
        <div className="quick-actions">
          {CHIPS.map((c) => (
            <button
              key={c.label}
              className="chip"
              data-fill={c.fill}
              onClick={() => {
                applyTo(boxRef.current, { kind: "fill", text: c.fill });
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
        <div className="composer">
          <textarea
            id="composer-input"
            rows={1}
            placeholder="Tell the agents what to build…"
            ref={boxRef}
            onInput={(e) => {
              autoGrow(e.currentTarget);
            }}
            onKeyDown={(e) => {
              if (!isSendKey(e)) return;
              e.preventDefault();
              sendNow();
            }}
          />
          <button className={sendClass(busy)} id="send-btn" onClick={sendNow}>
            {sendLabel(busy)}
          </button>
        </div>
        <div className="composer-hint">
          Enter to send · Shift+Enter for newline · paste images · hold the mic to dictate
        </div>
      </div>
    </div>
  );
}
