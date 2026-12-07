// The Design card in the chat (design.js:21-122, 214-293), screen "design": the owner approves a
// technical Design per slice or asks for a change. Rules come from design-rules.js; the draft lives
// in component state. Choice, Labelled and DesignActions are exported for the findings screen,
// which DesignFindings.jsx draws when `screen` is "findings".
import { useRef, useState } from "react";
import { appStore } from "../../core/store.js";
import { answerApproval } from "./approval-actions.js";
import { isNoChange, missingAnswer } from "../../../../client/features/approvals/design-rules.js";
import { togetherOf, togetherWords } from "../../../../lib/issue-texts.js";
import CardFrame from "./CardFrame.jsx";
import DesignFindings from "./DesignFindings.jsx";

/** @typedef {import("../../../../client/core/store.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").DesignScreen} DesignScreen */
/** @typedef {import("../../../../client/features/approvals/design-rules.js").DraftAnswer} DraftAnswer */
/** @typedef {{ n: number, title: string, text: string, together?: number[] }} Slice */
/** @typedef {Record<string, HTMLDivElement | null>} BlockRefs */

const SLICE_OPTIONS = /** @type {Array<[string, string]>} */ ([
  ["approve", "Approve"],
  ["change", "Change"],
]);

/** A pair of answer buttons (design.js:21-44); the picked one is "primary".
 * @param {{ options: Array<[string, string]>, value: string | undefined, disabled: boolean, onPick: (v: string) => void }} props */
export function Choice({ options, value, disabled, onPick }) {
  return (
    <div className="form-options design-choice">
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          className={value === v ? "btn primary" : "btn"}
          disabled={disabled}
          onClick={() => {
            onPick(v);
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** A label and its text (design.js:47-51). @param {{ label: string, text: string, muted?: boolean }} props */
export function Labelled({ label, text, muted = false }) {
  return (
    <div className={muted ? "design-row muted" : "design-row"}>
      <div className="design-label">{label}</div>
      <div className="design-text">{text}</div>
    </div>
  );
}

/** Submit and Skip (design.js:215-231). `values` returns the reply values, or null to refuse:
 * nothing is sent then. @param {{ approval: Approval, send: (msg: object) => void, label: string, values: () => DraftAnswer | null }} props */
export function DesignActions({ approval, send, label, values }) {
  const settled = Boolean(approval.settled);
  const submit = () => {
    const v = values();
    if (!v) return;
    answerApproval({ store: appStore, send }, approval, { values: v }, "✓ Submitted");
  };
  const skip = () => {
    answerApproval({ store: appStore, send }, approval, { cancelled: true }, "✕ Skipped", true);
  };
  return (
    <div className="approval-actions">
      <button type="button" className="btn primary" disabled={settled} onClick={submit}>
        {label}
      </button>
      <button type="button" className="btn ghost" disabled={settled} onClick={skip}>
        Skip
      </button>
    </div>
  );
}

/** One slice block (design.js:58-68): numbered title when `many`, text, `together` words; no slice
 * is the bare head "The whole design". @param {{ s: Slice | null, many: boolean, invalid: boolean,
 * blockRef: (node: HTMLDivElement | null) => void, children: import("react").ReactNode }} props */
function SliceBlock({ s, many, invalid, blockRef, children }) {
  const mark = s ? togetherWords(togetherOf(s)) : "";
  return (
    <div className={invalid ? "design-block invalid" : "design-block"} ref={blockRef}>
      <div className="design-block-head">
        {s ? (many ? `${s.n}. ${s.title}` : s.title) : "The whole design"}
      </div>
      {s ? <div className="design-text">{s.text}</div> : null}
      {mark ? <div className="design-text muted">{mark}</div> : null}
      {children}
    </div>
  );
}

/** Screen "design" (design.js:74-122, 257-292).
 * @param {{ approval: Approval, send: (msg: object) => void, input: Extract<DesignScreen, { screen: "design" }> }} props */
function DesignScreenBody({ approval, send, input }) {
  const settled = Boolean(approval.settled);
  const [slices, setSlices] = useState(/** @type {Record<string, string>} */ ({}));
  const [loss, setLoss] = useState(false);
  const [change, setChange] = useState("");
  const [invalid, setInvalid] = useState(/** @type {string[]} */ ([]));
  /** @type {import("react").RefObject<BlockRefs>} */
  const blocks = useRef({});
  /** @param {string} key */
  const clear = (key) => {
    setInvalid((keys) => keys.filter((k) => k !== key));
  };
  /** @param {string} key */
  const setRef = (key) => (/** @type {HTMLDivElement | null} */ node) => {
    blocks.current[key] = node;
  };
  const lines = input.lines ?? [];
  const list = input.slices ?? [];
  const many = list.length > 1;
  const shown = many ? list : [list[0] ?? null];
  const lossLine = lines.find((l) => l.id === "notDelivered");

  const read = () => {
    /** @type {DraftAnswer} */
    const draft = { slices: { ...slices } };
    if (loss) draft.loss = "accept";
    const text = change.trim();
    if (text) draft.change = text;
    const miss = missingAnswer(input, draft);
    if (!miss) return draft;
    const key = "key" in miss ? `a:${miss.key}` : miss.kind;
    setInvalid((keys) => (keys.includes(key) ? keys : [...keys, key]));
    blocks.current[key]?.scrollIntoView({ behavior: "smooth", block: "center" });
    return null;
  };

  return (
    <div className="approval-body design">
      <div className="design-lines">
        {lines.map((l) => (
          <Labelled key={l.id} label={l.label} text={l.text} muted={isNoChange(l.text)} />
        ))}
      </div>
      {shown.map((s) => {
        const key = many && s ? String(s.n) : "1";
        return (
          <SliceBlock
            key={key}
            s={s}
            many={many}
            invalid={invalid.includes(`a:${key}`)}
            blockRef={setRef(`a:${key}`)}
          >
            <Choice
              options={SLICE_OPTIONS}
              value={slices[key]}
              disabled={settled}
              onPick={(v) => {
                setSlices((a) => ({ ...a, [key]: v }));
                clear(`a:${key}`);
              }}
            />
          </SliceBlock>
        );
      })}
      {input.loss ? (
        <div
          className={
            invalid.includes("loss")
              ? "design-block design-loss invalid"
              : "design-block design-loss"
          }
          ref={setRef("loss")}
        >
          <div className="design-block-head">Not delivered</div>
          <div className="design-text">{lossLine?.text ?? ""}</div>
          <label className="form-check">
            <input
              type="checkbox"
              checked={loss}
              disabled={settled}
              onChange={(e) => {
                setLoss(e.target.checked);
                clear("loss");
              }}
            />
            I accept that this is not delivered
          </label>
        </div>
      ) : null}
      <div
        className={invalid.includes("change") ? "form-field invalid" : "form-field"}
        ref={setRef("change")}
      >
        <label className="form-label">
          What to change
          {Object.values(slices).includes("change") ? <span className="req"> *</span> : null}
        </label>
        <textarea
          className="form-input"
          rows={3}
          value={change}
          disabled={settled}
          onChange={(e) => {
            setChange(e.target.value);
            clear("change");
          }}
        />
      </div>
      <DesignActions approval={approval} send={send} label="Submit" values={read} />
    </div>
  );
}

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function DesignCard({ approval, send }) {
  const input = approval.design;
  const title = input ? `#${input.issue} · ${input.title}` : "Design";
  return (
    <CardFrame approval={approval} title={title}>
      {input?.screen === "design" ? (
        <DesignScreenBody approval={approval} send={send} input={input} />
      ) : input?.screen === "findings" ? (
        <DesignFindings approval={approval} send={send} input={input} />
      ) : (
        <div className="approval-body design" />
      )}
    </CardFrame>
  );
}
