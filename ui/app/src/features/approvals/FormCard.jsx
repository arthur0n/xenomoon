// The form card in the chat: the agent's typed form (note, checkbox, select,
// multiselect, text, number, textarea), one Other with a words box (#288: words typed are Other,
// sent past a required choice, as `other` apart from the values), Skip and Send. #304: every
// button only selects (typed words select Other); Send sends. The draft lives in component state
// and the rules in card-rules.js; Send with no pick marks missing required fields and scrolls to
// the first one. A sending or settled card disables every control (card-view.js).
import { useRef, useState } from "react";
import { appStore } from "../../core/store.js";
import { answerApproval } from "./approval-actions.js";
import {
  OTHER_LABEL,
  OTHER_LINE,
  OTHER_MEANING,
  OTHER_PICK,
  canSend,
  choiceOnWords,
  formInitial,
  formMissing,
  formReply,
  pickChoice,
  togglePick,
} from "./card-rules.js";
import { cardView } from "./card-view.js";
import CardFrame from "./CardFrame.jsx";
import { ChoiceButton, SendButton } from "./ChoiceSend.jsx";
import OptionTradeOff from "../../components/OptionTradeOff.jsx";

/** @typedef {import("../../core/state.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").FormField} FormField */
/** @typedef {string | boolean | string[]} FieldDraft */

/** The fixed line under the buttons: what Send and Skip do (#230, #304). */
export const FORM_BUTTONS_MEANING =
  "Send sends your answers to the agent, which goes on with them. Skip, then Send, closes the " +
  "form unanswered: the agent goes on without your answers.";

/** One field's control; notes are rendered by the caller.
 * @param {{ f: FormField, value: FieldDraft | undefined, disabled: boolean, onChange: (v: FieldDraft) => void }} props */
function FieldControl({ f, value, disabled, onChange }) {
  if (f.type === "checkbox") {
    return (
      <>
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
        <OptionTradeOff upside={f.upside} downside={f.downside} />
      </>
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
              <ChoiceButton
                selected={picks.includes(opt.label)}
                disabled={disabled}
                onPick={() => {
                  onChange(togglePick(picks, opt.label, f.type === "multiselect"));
                }}
              >
                {opt.label}
              </ChoiceButton>
              {opt.description ? (
                <div>
                  <span className="form-option-meaning">{opt.description}</span>
                  <OptionTradeOff upside={opt.upside} downside={opt.downside} />
                </div>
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
  const [pick, setPick] = useState(/** @type {string | null} */ (null));
  /** @type {import("react").RefObject<Record<string, HTMLDivElement | null>>} */
  const wraps = useRef({});

  /** @param {string} id @param {FieldDraft} v */
  const change = (id, v) => {
    setDraft((d) => ({ ...d, [id]: v }));
    setInvalid((ids) => ids.filter((x) => x !== id));
  };
  const said = pick === OTHER_PICK ? own.trim() : "";
  const submit = () => {
    // Other (#288): his words, sent past a required choice, never a yes.
    const missing = said ? [] : formMissing(fields, draft);
    if (missing.length) {
      setInvalid(missing);
      wraps.current[missing[0] ?? ""]?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    const note = said ? `✓ Other: ${said}` : "✓ Submitted";
    answerApproval({ store: appStore, send }, approval, formReply(fields, draft, said), note);
  };
  const sendPick = () => {
    if (pick !== "skip") submit();
    else
      answerApproval({ store: appStore, send }, approval, { cancelled: true }, "✕ Skipped", true);
  };
  /** @param {string} choice */
  const choose = (choice) => {
    setPick((p) => pickChoice(p, choice, { words: own }));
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
          {/* Other (#288): the form's one own choice; Send sends the words typed below. */}
          <div className="form-options described">
            <div className="form-option">
              <ChoiceButton
                selected={pick === OTHER_PICK}
                disabled={locked || !own.trim()}
                onPick={() => {
                  choose(OTHER_PICK);
                }}
              >
                {OTHER_LABEL}
              </ChoiceButton>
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
              const words = e.target.value;
              setOwn(words);
              setPick((p) => choiceOnWords(p, words));
              setInvalid([]);
            }}
          />
          <div className="form-other-line">{OTHER_LINE}</div>
        </div>
        <div className="approval-actions">
          <ChoiceButton
            className="ghost"
            selected={pick === "skip"}
            disabled={locked}
            onPick={() => {
              choose("skip");
            }}
          >
            Skip
          </ChoiceButton>
          {/* Words with Other unselected send nothing: pick Other again or empty the box. */}
          <SendButton
            disabled={!canSend({ locked, pick, words: own, emptyOk: !own.trim() })}
            onSend={sendPick}
          />
        </div>
        <div className="form-buttons-meaning">{FORM_BUTTONS_MEANING}</div>
      </div>
    </CardFrame>
  );
}
