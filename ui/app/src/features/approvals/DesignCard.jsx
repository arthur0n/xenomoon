// The Design card in the chat, screen "design": the owner approves a
// technical Design per slice or asks for a change. Rules come from design-rules.js; the draft lives
// in component state. Choice, Labelled and DesignActions are exported for the findings screen,
// which DesignFindings.jsx draws when `screen` is "findings".
import { useRef, useState } from "react";
import { appStore } from "../../core/store.js";
import { answerApproval } from "./approval-actions.js";
import {
  asksLines,
  designReply,
  isNoChange,
  missingAnswer,
  otherValues,
  typedOnly,
} from "./design-rules.js";
import { ChangedMark, FoldedSlice, RemovedParts } from "./DesignChanged.jsx";
import { OTHER_LABEL, OTHER_LINE, OTHER_MEANING } from "./card-rules.js";
import { togetherOf, togetherWords } from "../../../../lib/issue-texts.js";
import { issueLabel } from "../../../../lib/issue-ref.js";
import { cardView } from "./card-view.js";
import CardFrame from "./CardFrame.jsx";
import DesignFindings from "./DesignFindings.jsx";
import DesignKeep from "./DesignKeep.jsx";

/** @typedef {import("../../core/state.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").DesignScreen} DesignScreen */
/** @typedef {import("./design-rules.js").DraftAnswer} DraftAnswer */
/** @typedef {{ n: number, title: string, text: string, together?: number[], approved?: true }} Slice */
/** @typedef {Record<string, HTMLDivElement | null>} BlockRefs */

const SLICE_OPTIONS = /** @type {Array<[string, string]>} */ ([
  ["approve", "Approve"],
  ["change", "Change"],
]);
/** The one answer when a re-showing asks no slice (#292). */
const LINES_OPTIONS = /** @type {Array<[string, string]>} */ ([
  ["approve", "Approve the changed lines"],
  ["change", "Change"],
]);

/** A pair of answer buttons; the picked one is "primary".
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

/** A label and its text; `changed` marks a line changed since the owner's approval (#292).
 * @param {{ label: string, text: string, muted?: boolean, changed?: boolean }} props */
export function Labelled({ label, text, muted = false, changed = false }) {
  return (
    <div className={muted ? "design-row muted" : "design-row"}>
      <div className="design-label">
        {label}
        {changed ? (
          <>
            {" "}
            <ChangedMark />
          </>
        ) : null}
      </div>
      <div className="design-text">{text}</div>
    </div>
  );
}

/** Submit, Other and Skip. `values` returns the reply values, or null to refuse:
 * nothing is sent then. Other (#288) sends the owner's `words` alone (`{ other }`): never an
 * approval or an OK. @param {{ approval: Approval, send: (msg: object) => void, label: string,
 * values: () => DraftAnswer | null, words: string }} props */
export function DesignActions({ approval, send, label, values, words }) {
  const locked = cardView(approval).locked;
  const submit = () => {
    const v = values();
    if (!v) return;
    answerApproval({ store: appStore, send }, approval, designReply(v), "✓ Submitted");
  };
  const other = () => {
    const v = otherValues(words);
    if (!v) return;
    answerApproval({ store: appStore, send }, approval, designReply(v), `✓ Other: ${v.other ?? ""}`, true); // prettier-ignore
  };
  const skip = () => {
    answerApproval({ store: appStore, send }, approval, designReply(null), "✕ Skipped", true);
  };
  return (
    <>
      <div className="approval-actions">
        <button type="button" className="btn primary" disabled={locked} onClick={submit}>
          {label}
        </button>
        <button
          type="button"
          className="btn design-other"
          title={OTHER_MEANING}
          disabled={locked || !words.trim()}
          onClick={other}
        >
          {OTHER_LABEL}
        </button>
        <button type="button" className="btn ghost" disabled={locked} onClick={skip}>
          Skip
        </button>
      </div>
      <div className="form-other-line">{OTHER_LINE}</div>
    </>
  );
}

/** One slice block: numbered title when `many`, text, `together` words; no slice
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

/** Screen "design".
 * @param {{ approval: Approval, send: (msg: object) => void, input: Extract<DesignScreen, { screen: "design" }> }} props */
function DesignScreenBody({ approval, send, input }) {
  const locked = cardView(approval).locked;
  const [slices, setSlices] = useState(/** @type {Record<string, string>} */ ({}));
  const [linesAnswer, setLinesAnswer] = useState(/** @type {string | undefined} */ (undefined));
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
  const changed = input.changed;
  const onlyLines = asksLines(input);

  const read = () => {
    /** @type {DraftAnswer} */
    const draft = { slices: { ...slices } };
    if (onlyLines && linesAnswer) draft.lines = linesAnswer;
    if (loss) draft.loss = "accept";
    const text = change.trim();
    if (text) draft.change = text;
    const typed = typedOnly(draft);
    if (typed) return typed;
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
          <Labelled
            key={l.id}
            label={l.label}
            text={l.text}
            muted={isNoChange(l.text)}
            changed={!!changed?.lines.includes(l.id)}
          />
        ))}
      </div>
      {shown.map((s) => {
        const key = many && s ? String(s.n) : "1";
        if (s?.approved) return <FoldedSlice key={key} s={s} many={many} />;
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
              disabled={locked}
              onPick={(v) => {
                setSlices((a) => ({ ...a, [key]: v }));
                clear(`a:${key}`);
              }}
            />
          </SliceBlock>
        );
      })}
      <DesignKeep keep={input.keep} changed={changed?.keep} />
      <RemovedParts removed={changed?.removed} removedKeep={changed?.removedKeep} />
      {onlyLines ? (
        <div
          className={
            invalid.includes("lines") ? "design-block design-lines-answer invalid" : "design-block design-lines-answer" // prettier-ignore
          }
          ref={setRef("lines")}
        >
          <div className="design-block-head">
            The changed lines <ChangedMark />
          </div>
          <Choice
            options={LINES_OPTIONS}
            value={linesAnswer}
            disabled={locked}
            onPick={(v) => {
              setLinesAnswer(v);
              clear("lines");
            }}
          />
        </div>
      ) : null}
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
              disabled={locked}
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
          {Object.values(slices).includes("change") || (onlyLines && linesAnswer === "change") ? (
            <span className="req"> *</span>
          ) : null}
        </label>
        <textarea
          className="form-input"
          rows={3}
          value={change}
          disabled={locked}
          onChange={(e) => {
            setChange(e.target.value);
            clear("change");
          }}
        />
      </div>
      <DesignActions approval={approval} send={send} label="Submit" values={read} words={change} />
    </div>
  );
}

/** @param {{ approval: Approval, send: (msg: object) => void }} props */
export default function DesignCard({ approval, send }) {
  const input = approval.design;
  const title = input ? `${issueLabel(input.issue)} · ${input.title}` : "Design";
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
