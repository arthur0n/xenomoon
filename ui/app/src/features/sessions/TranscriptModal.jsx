// The "harvest a transcript" window: title, "building" line and raw
// transcript bound to the draft store (transcript-draft.js), which outlives the window. "Add & harvest"
// saves once at a time; on success: clear, close, reload the project state, add the prompt as a user
// turn and send it (no thinking step). Rules: transcript-view.js.
import { useEffect, useRef } from "react";
import { Modal } from "../../components/Modal.jsx";
import { modals } from "../../core/modals.js";
import { projectInfo } from "../../core/project-info.js";
import { appStore } from "../../core/store.js";
import { saveOutcome, submitCheck } from "./transcript-view.js";
import { transcriptData } from "./transcript-data.js";
import { editable, transcriptDraft, useTranscriptDraft } from "./transcript-draft.js";

/** Save the draft and start the harvest; runs to the end even when the window was closed meanwhile.
 * @param {(msg: object) => void} send @param {() => void} focusText */
async function submit(send, focusText) {
  const d = transcriptDraft.get();
  if (d.saving) return;
  const check = submitCheck(d);
  if ("error" in check) {
    transcriptDraft.set({ error: check.error });
    focusText();
    return;
  }
  transcriptDraft.set({ error: "", saving: true });
  const result = await transcriptData.save(check.body);
  const first = saveOutcome(result, d.building, "");
  if (first.kind === "error") {
    transcriptDraft.set({ error: first.error, saving: false });
    return;
  }
  transcriptDraft.clear();
  modals.close("transcript");
  void projectInfo.reload();
  const cid = appStore.addUser(first.prompt);
  const done = saveOutcome(result, d.building, cid);
  if (done.kind === "saved") send(done.message);
}

/** @param {{ send: (msg: object) => void }} props */
function TranscriptBody({ send }) {
  const d = useTranscriptDraft();
  // Read-only while a save is pending: its success clears the draft (editable, transcript-draft.js).
  const locked = !editable(d);
  /** @type {import("react").RefObject<HTMLInputElement | null>} */
  const titleRef = useRef(null);
  /** @type {import("react").RefObject<HTMLTextAreaElement | null>} */
  const textRef = useRef(null);
  // Mounted only while open, so this runs on each open.
  useEffect(() => {
    titleRef.current?.focus();
  }, []);
  return (
    <>
      <p className="modal-sub">
        Paste a raw video transcript. The framework saves it to the game&apos;s{" "}
        <code>transcripts/</code> folder and runs the <strong>researcher</strong> (transcript mode)
        on it.
      </p>
      <label className="form-label" htmlFor="transcript-title">
        Title
      </label>
      <input
        className="form-input"
        id="transcript-title"
        placeholder="e.g. trpc error handling"
        ref={titleRef}
        readOnly={locked}
        value={d.title}
        onChange={(e) => {
          transcriptDraft.set({ title: e.target.value });
        }}
      />
      <label className="form-label" htmlFor="transcript-building">
        What are we about to build? <span className="muted">(optional)</span>
      </label>
      <input
        className="form-input"
        id="transcript-building"
        placeholder="e.g. baked lighting for the blockout levels"
        readOnly={locked}
        value={d.building}
        onChange={(e) => {
          transcriptDraft.set({ building: e.target.value });
        }}
      />
      <label className="form-label" htmlFor="transcript-text">
        Raw transcript <span className="req">*</span>
      </label>
      <textarea
        className="form-input"
        id="transcript-text"
        rows={10}
        placeholder="Paste the raw video transcript here…"
        ref={textRef}
        readOnly={locked}
        value={d.text}
        onChange={(e) => {
          transcriptDraft.set({ text: e.target.value });
        }}
      />
      <div className="modal-error" id="transcript-error">
        {d.error}
      </div>
      <div className="modal-actions">
        <button
          className="btn ghost"
          id="transcript-cancel"
          onClick={() => {
            modals.close("transcript");
          }}
        >
          Cancel
        </button>
        <button
          className="btn primary"
          id="transcript-submit"
          disabled={d.saving}
          onClick={() => {
            void submit(send, () => textRef.current?.focus());
          }}
        >
          Add &amp; harvest
        </button>
      </div>
    </>
  );
}

/** The window's frame: around its content, and around its guard's message after a crash.
 * @param {import("react").ReactNode} m */
export const transcriptFrame = (m) => (
  <Modal name="transcript" id="transcript-modal" head="Harvest a transcript">
    {m}
  </Modal>
);

/** @param {{ send: (msg: object) => void }} props */
export default function TranscriptModal({ send }) {
  return transcriptFrame(<TranscriptBody send={send} />);
}
