// The composer zone of the old page (index.html:226-281): the quick-fill chips, pasted images
// (#composer-attachments), the input box that grows to 120 px, the send button ("Queue Message"
// while busy), the hold-to-talk mic (MicButton.jsx) and the hints; the transcript chip opens TranscriptModal.
// Rules: composer-send.js, attachments.js, attachment-slots.js; image decoding: image-read.js.
import { useEffect, useRef, useState } from "react";
import { appStore, useStore } from "../../core/store.js";
import { grownHeight, isSendKey, sendClass, sendComposer, sendLabel } from "./composer-send.js";
import { applyRequest, onComposerRequest } from "./composer-text.js";
import { pastedImageFiles } from "./attachments.js";
import {
  addSlots,
  canSendNow,
  failSlot,
  readyAttachments,
  removeSlot,
  resolveSlot,
} from "./attachment-slots.js";
import { readImage } from "./image-read.js";
import MicButton, { useDictation } from "./MicButton.jsx";
import { modals } from "../../core/modals.js";
import TranscriptModal from "../sessions/TranscriptModal.jsx";

/** @typedef {import("./attachment-slots.js").Slot} Slot */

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
  /** @type {[readonly Slot[], import("react").Dispatch<import("react").SetStateAction<readonly Slot[]>>]} */
  const [slots, setSlots] = useState(/** @type {readonly Slot[]} */ ([]));
  const nextId = useRef(0);
  /** @type {import("react").RefObject<HTMLButtonElement | null>} */
  const micRef = useRef(null);
  /** @type {import("react").RefObject<HTMLDivElement | null>} */
  const micHintRef = useRef(null);
  const cancelDictation = useDictation({
    boxRef,
    buttonRef: micRef,
    hintRef: micHintRef,
    onChange: () => {
      if (boxRef.current) autoGrow(boxRef.current);
    },
  });
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const sendable = canSendNow(slots);

  const sendNow = () => {
    const box = boxRef.current;
    // While an image is still being read the send is refused, so it neither goes without it nor
    // joins the next message.
    if (!box || !sendable) return;
    // onSent: a hold still open belongs to the sent message, so its late speech must not land in
    // the next draft (an image-only send leaves the box "" as it was; the outside-change check
    // misses it).
    const deps = { store, send, onSent: cancelDictation };
    if (!sendComposer(box.value, deps, readyAttachments(slots))) return;
    box.value = "";
    setSlots([]);
    autoGrow(box);
  };

  /** @param {import("react").ClipboardEvent<HTMLTextAreaElement>} e */
  const onPaste = (e) => {
    const files = pastedImageFiles(e.clipboardData.items);
    if (!files.length) return;
    e.preventDefault();
    const reads = files.map((file) => ({ file, id: ++nextId.current }));
    setSlots((list) =>
      addSlots(
        list,
        reads.map((r) => r.id),
      ),
    );
    reads.forEach(({ file, id }) => {
      void readImage(file).then(
        (att) => {
          if (alive.current) setSlots((list) => resolveSlot(list, id, att));
        },
        () => {
          if (alive.current) setSlots((list) => failSlot(list, id));
        },
      );
    });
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
          <button
            className="chip"
            id="transcript-open"
            onClick={() => {
              modals.open("transcript");
            }}
          >
            + harvest transcript
          </button>
        </div>
        <TranscriptModal send={send} />
        <div className="composer-attachments" id="composer-attachments" hidden={slots.length === 0}>
          {slots.map((slot) => (
            <span className="attach-chip" key={slot.id}>
              {slot.attachment ? <img src={slot.attachment.dataUrl} alt="pasted image" /> : "…"}
              <button
                title="Remove image"
                onClick={() => {
                  setSlots((list) => removeSlot(list, slot.id));
                }}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
        <div className="composer">
          <textarea
            id="composer-input"
            rows={1}
            placeholder="Tell the agents what to build…"
            ref={boxRef}
            onPaste={onPaste}
            onInput={(e) => {
              autoGrow(e.currentTarget);
            }}
            onKeyDown={(e) => {
              if (!isSendKey(e)) return;
              e.preventDefault();
              sendNow();
            }}
          />
          <MicButton buttonRef={micRef} />
          <button className={sendClass(busy)} id="send-btn" disabled={!sendable} onClick={sendNow}>
            {sendLabel(busy)}
          </button>
        </div>
        <div className="composer-dictation-hint" id="mic-hint" role="status" ref={micHintRef} />
        <div className="composer-hint">
          Enter to send · Shift+Enter for newline · paste images · hold the mic to dictate
        </div>
      </div>
    </div>
  );
}
