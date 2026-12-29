// The chips above the composer's input (#composer-attachments): one per pasted or dropped file,
// in order, each with a remove button: an image shows a small picture, a PDF or text file its name
// and size, a file still being read "…". Under the chips, one line per refused file: its name and
// why (#composer-refused).
import { refusalLines, sizeText } from "../../../../lib/dropped-files.js";

/** @typedef {import("./attachment-slots.js").Slot} Slot */
/** @typedef {import("../../../../lib/dropped-files.js").Refusal} Refusal */

/** @param {{ slot: Slot }} props */
function ChipBody({ slot }) {
  if (slot.attachment) return <img src={slot.attachment.dataUrl} alt="pasted image" />;
  if (slot.file) {
    return (
      <span className="attach-file">
        {slot.file.name} <span className="attach-size">{sizeText(slot.file.bytes)}</span>
      </span>
    );
  }
  return "…";
}

/** @param {{ slots: readonly Slot[], refused: readonly Refusal[], onRemove: (id: number) => void }} props */
export default function ComposerFiles({ slots, refused, onRemove }) {
  return (
    <>
      <div className="composer-attachments" id="composer-attachments" hidden={slots.length === 0}>
        {slots.map((slot) => (
          <span className="attach-chip" key={slot.id}>
            <ChipBody slot={slot} />
            <button
              title={slot.file ? "Remove file" : "Remove image"}
              onClick={() => {
                onRemove(slot.id);
              }}
            >
              ✕
            </button>
          </span>
        ))}
      </div>
      {refused.length > 0 && (
        <div className="composer-refused" id="composer-refused" role="status">
          {refusalLines(refused).map((line, i) => (
            // a refused list never reorders, so the position is a stable key
            <div key={String(i)}>{line}</div>
          ))}
        </div>
      )}
    </>
  );
}
