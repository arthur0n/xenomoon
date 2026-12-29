// The composer zone: the quick-fill chips, pasted images and dropped files (ComposerFiles.jsx, in
// its own guard), the input box that grows to 120 px, the send button (always Send; gray
// while busy, #304), the hold-to-talk mic (MicButton.jsx) and the hints; the transcript chip opens
// TranscriptModal, which sits in its own guard. The whole box is the drop area.
// Rules: composer-send.js, attachments.js, attachment-slots.js; attachments: composer-files.js.
import { useEffect, useRef } from "react";
import { appStore, useStore } from "../../core/store.js";
import { grownHeight, isSendKey, sendClass, sendComposer, sendLabel } from "./composer-send.js";
import { applyRequest, onComposerRequest, pageTextAfter } from "./composer-text.js";
import { pastedImageFiles } from "./attachments.js";
import { canSendNow, readyAttachments, readyFiles } from "./attachment-slots.js";
import { useComposerFiles } from "./composer-files.js";
import ComposerFiles from "./ComposerFiles.jsx";
import MicButton, { useDictation } from "./MicButton.jsx";
import { modals } from "../../core/modals.js";
import TranscriptModal, { transcriptFrame } from "../sessions/TranscriptModal.jsx";
import { WindowGuard } from "../../components/WindowGuard.jsx";
import { PartGuard } from "../../components/PartGuard.jsx";
import { QUICK_CHIPS } from "./quick-chips.js";

/** @param {HTMLTextAreaElement} box - re-measure and grow */
function autoGrow(box) {
  box.style.height = "auto";
  box.style.height = `${grownHeight(box.scrollHeight)}px`;
}

/** Put a request's text in the box, grow it and focus it; `page` keeps the page text the box now
 * holds (pageTextAfter), so a send of it unchanged is marked built (#319).
 * @param {HTMLTextAreaElement | null} box @param {import("./composer-text.js").ComposerRequest} req
 * @param {{ current: string | null }} page */
function applyTo(box, req, page) {
  if (!box) return;
  const prev = box.value;
  box.value = applyRequest(prev, req);
  page.current = pageTextAfter(prev, req, box.value, page.current);
  autoGrow(box);
  box.focus();
}

/** @param {{ send: (msg: object) => void, store?: import("../../core/store.js").AppStore }} props */
export default function Composer({ send, store = appStore }) {
  const busy = useStore((s) => s.busy, store);
  /** @type {import("react").RefObject<HTMLTextAreaElement | null>} */
  const boxRef = useRef(null);
  /** The page text the box holds (a chip's or another feature's fill), null once the owner's words
   * are in it. @type {import("react").RefObject<string | null>} */
  const pageRef = useRef(null);
  const files = useComposerFiles(store);
  const { slots } = files;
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
  const sendable = canSendNow(slots);

  const sendNow = () => {
    const box = boxRef.current;
    // While an image or file is still being read the send is refused, so it neither goes without
    // it nor joins the next message.
    if (!box || !sendable) return;
    // onSent: a hold still open belongs to the sent message, so its late speech must not land in
    // the next draft (an image-only send leaves the box "" as it was; the outside-change check
    // misses it).
    const deps = { store, send, onSent: cancelDictation, pageText: pageRef.current };
    if (!sendComposer(box.value, deps, readyAttachments(slots), readyFiles(slots))) return;
    box.value = "";
    pageRef.current = null;
    files.clear();
    autoGrow(box);
  };

  /** @param {import("react").ClipboardEvent<HTMLTextAreaElement>} e */
  const onPaste = (e) => {
    files.onPasteImages(e, pastedImageFiles(e.clipboardData.items));
  };

  // Requests from other features (fillComposer / appendToComposer); StrictMode-safe: the channel
  // keeps one listener and drains its queue once.
  useEffect(
    () =>
      onComposerRequest((req) => {
        applyTo(boxRef.current, req, pageRef);
      }),
    [],
  );

  return (
    <div className="composer-zone">
      {/* the whole chat box is the drop area, lit while a file is over it */}
      <div
        className={files.over ? "composer-inner drop-over" : "composer-inner"}
        {...files.dropProps}
      >
        <div className="quick-actions">
          {QUICK_CHIPS.map((c) => (
            <button
              key={c.label}
              className="chip"
              data-fill={c.fill}
              onClick={() => {
                applyTo(boxRef.current, { kind: "fill", text: c.fill }, pageRef);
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
        <WindowGuard name="transcript" part="Transcript window" frame={transcriptFrame}>
          <TranscriptModal send={send} />
        </WindowGuard>
        <PartGuard part="file list">
          <ComposerFiles slots={slots} refused={files.refused} onRemove={files.remove} />
        </PartGuard>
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
          Enter to send · Shift+Enter for newline · paste images · drop files · hold the mic to
          dictate
        </div>
      </div>
    </div>
  );
}
