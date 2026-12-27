// The form card in the chat: the agent's typed form (note, checkbox, select,
// multiselect, text, number, textarea), one Other with a words box (#288: words typed are Other,
// sent with no pick, also past a required choice, as `other` apart from the values), Submit and
// Skip. The draft lives in component state and
// the rules in card-rules.js; Submit marks missing required fields and scrolls to the first one.
// A sending or settled card disables every control (card-view.js).
import { useRef, useState } from "react";
import { appStore } from "../../core/store.js";
import { answerApproval } from "./approval-actions.js";
import {
  OTHER_LABEL,
  OTHER_LINE,
  OTHER_MEANING,
  formInitial,
  formMissing,
  formReply,
  togglePick,
} from "./card-rules.js";
import { cardView } from "./card-view.js";
import CardFrame from "./CardFrame.jsx";

/** @typedef {import("../../core/state.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").FormField} FormField */
/** @typedef {string | boolean | string[]} FieldDraft */

/** The fixed line under the buttons: what Submit and Skip do (#230). */
export const FORM_BUTTONS_MEANING =
  "Submit sends your answers to the agent, which goes on with them. Skip closes the form " +
  "unanswered: the agent goes on without your answers.";

/** One field's control; notes are rendered by the caller.
 * @param {{ f: FormField, value: FieldDraft | undefined, disabled: boolean, onChange: (v: FieldDraft) => void }} props */
function FieldControl({ f, value, disabled, onChange }) {
  if (f.type === "checkbox") {
    return (
      <label className="form-check">
        <input
          type="checkbox"
          checked={value === true}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.checked);
          }}
        />
        {f.label ?? f.id}
      </label>
    );
  }
  const label = (
    <label className="form-label">
      {f.label ?? f.id}
      {f.required ? <span className="req"> *</span> : null}
    </label>
  );
  if (f.type === "select" || f.type === "multiselect") {
    const picks = Array.isArray(value) ? value : [];
    const options = f.options ?? [];
    // Options that say what they do stand one per line, each meaning beside its button (#230).
    const described = options.some((o) => o.description);
    return (
      <>
        {label}
        <div className={described ? "form-options described" : "form-options"}>
          {options.map((opt) => (
            <div key={opt.label} className="form-option">
              <button
                type="button"
                className={picks.includes(opt.label) ? "btn primary" : "btn"}
                disabled={disabled}
                onClick={() => {
                  onChange(togglePick(picks, opt.label, f.type === "multiselect"));
                }}
              >
                {opt.label}
              </button>
              {opt.description ? (
                <span className="form-option-meaning">{opt.description}</span>
              ) : null}
            </div>
          ))}
        </div>
      </>
    );
  }
  const text = typeof value === "string" ? value : "";
  /** @param {{ target: { value: string } }} e */
  const onInput = (e) => {
    onChange(e.target.value);
  };
  return (
    <>
      {label}
      {f.type === "textarea" ? (
        <textarea
          className="form-input"
          rows={3}
          placeholder={f.placeholder}
          value={text}
          disabled={disabled}
          onChange={onInput}
        />
      ) : (
        <input
          className="form-input"
          type={f.type === "number" ? "number" : "text"}
          placeholder={f.placeholder}
          value={text}
          disabled={disabled}
          onChange={onInput}
        />
      )}
    </>
  );
}

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function FormCard({ approval, send }) {
  const form = approval.form ?? {};
  const fields = form.fields ?? [];
  const locked = cardView(approval).locked;
  const [draft, setDraft] = useState(() => formInitial(fields));
  const [invalid, setInvalid] = useState(/** @type {string[]} */ ([]));
  const [own, setOwn] = useState("");
  /** @type {import("react").RefObject<Record<string, HTMLDivElement | null>>} */
  const wraps = useRef({});

  /** @param {string} id @param {FieldDraft} v */
  const change = (id, v) => {
    setDraft((d) => ({ ...d, [id]: v }));
    setInvalid((ids) => ids.filter((x) => x !== id));
  };
  const said = own.trim();
  const submit = () => {
    // Words typed are Other (#288): sent past a required choice, never a yes.
    const missing = said ? [] : formMissing(fields, draft);
    if (missing.length) {
      setInvalid(missing);
      wraps.current[missing[0] ?? ""]?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const note = said ? `✓ Other: ${said}` : "✓ Submitted";
    answerApproval({ store: appStore, send }, approval, formReply(fields, draft, own), note);
  };
  const skip = () => {
    answerApproval({ store: appStore, send }, approval, { cancelled: true }, "✕ Skipped", true);
  };

  return (
    <CardFrame approval={approval} title={form.title ?? "Form"}>
      <div className="approval-body">
        {form.description ? <div className="form-desc">{form.description}</div> : null}
        {fields.map((f) => (
          <div
            key={f.id}
            className={invalid.includes(f.id) ? "form-field invalid" : "form-field"}
            ref={(node) => {
              wraps.current[f.id] = node;
            }}
          >
            {f.type === "note" ? (
              <>
                {f.label ? <div className="form-note-label">{f.label}</div> : null}
                {f.value != null ? <div className="form-note">{String(f.value)}</div> : null}
              </>
            ) : (
              <FieldControl
                f={f}
                value={draft[f.id]}
                disabled={locked}
                onChange={(v) => {
                  change(f.id, v);
                }}
              />
            )}
          </div>
        ))}
        <div className="form-field form-other">
          {/* Other (#288): the form's one own choice; it sends the words typed below. */}
          <div className="form-options described">
            <div className="form-option">
              <button type="button" className="btn" disabled={locked || !said} onClick={submit}>
                {OTHER_LABEL}
              </button>
              <span className="form-option-meaning">{OTHER_MEANING}</span>
            </div>
          </div>
          <textarea
            className="form-input"
            rows={2}
            aria-label="Your words"
            placeholder="or type your own answer…"
            value={own}
            disabled={locked}
            onChange={(e) => {
              setOwn(e.target.value);
              setInvalid([]);
            }}
          />
          <div className="form-other-line">{OTHER_LINE}</div>
        </div>
        <div className="approval-actions">
          <button type="button" className="btn primary" disabled={locked} onClick={submit}>
            {form.submitLabel ?? "Submit"}
          </button>
          <button type="button" className="btn ghost" disabled={locked} onClick={skip}>
            Skip
          </button>
        </div>
        <div className="form-buttons-meaning">{FORM_BUTTONS_MEANING}</div>
      </div>
    </CardFrame>
  );
}
