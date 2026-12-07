// The Design card's "findings" screen (design.js:124-212, 243-293): the owner answers each kept
// Codex finding (change the design or leave it), per finding or per seriousness group; the dropped
// findings sit behind a toggle. Rules come from design-rules.js; the draft lives in component state.
import { useRef, useState } from "react";
import { missingAnswer } from "../../../../client/features/approvals/design-rules.js";
import { Choice, DesignActions, Labelled } from "./DesignCard.jsx";

/** @typedef {import("../../../../client/core/store.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").DesignScreen} DesignScreen */
/** @typedef {Extract<DesignScreen, { screen: "findings" }>} FindingsScreen */
/** @typedef {FindingsScreen["findings"][number]} Finding */
/** @typedef {NonNullable<FindingsScreen["dropped"]>} Dropped */
/** @typedef {import("../../../../client/features/approvals/design-rules.js").DraftAnswer} DraftAnswer */

const SERIOUS = ["must fix", "should fix", "small"];
const FINDING_OPTIONS = /** @type {Array<[string, string]>} */ ([
  ["change", "Change the design"],
  ["leave", "Leave it"],
]);
const GROUP_WORDS = /** @type {Array<[string, string]>} */ ([
  ["change", "Change"],
  ["leave", "Leave"],
]);

/** The agent's view of a finding (design.js:128-134); nothing on an input without a view.
 * @param {{ f: { view?: string, why?: string } }} props */
function ViewLine({ f }) {
  if (f.view !== "agree" && f.view !== "disagree") return null;
  const verb = f.view === "agree" ? "agrees" : "disagrees";
  return (
    <div className="design-view" data-view={f.view}>
      {`Agent: ${verb} — ${f.why ?? ""}`}
    </div>
  );
}

/** The dropped findings behind a toggle (design.js:162-170). @param {{ head: string, dropped: Dropped }} props */
function DroppedFold({ head, dropped }) {
  return (
    <details className="design-dropped">
      <summary>{head}</summary>
      {dropped.map((d) => (
        <div key={d.id} className="design-text">
          {`${d.id} — dropped by the ${d.by}: ${d.why}`}
        </div>
      ))}
    </details>
  );
}

/** One kept finding (design.js:186-208). @param {{ f: Finding, value: string | undefined,
 * invalid: boolean, disabled: boolean, blockRef: (node: HTMLDivElement | null) => void,
 * onPick: (v: string) => void }} props */
function FindingBlock({ f, value, invalid, disabled, blockRef, onPick }) {
  return (
    <div className={invalid ? "design-block invalid" : "design-block"} ref={blockRef}>
      <span className="design-badge" data-serious={f.serious}>
        {f.serious}
      </span>
      <Labelled label="What is wrong" text={f.wrong} />
      <Labelled label="What would happen" text={f.happens} />
      <Labelled label="What Codex suggests" text={f.suggests} />
      <ViewLine f={f} />
      <details className="design-original">
        <summary>Codex&apos;s own text</summary>
        <div className="design-text">{f.original}</div>
      </details>
      <Choice options={FINDING_OPTIONS} value={value} disabled={disabled} onPick={onPick} />
    </div>
  );
}

/** The full findings screen: group buttons, finding blocks, dropped fold, "What to change", actions.
 * @param {{ approval: Approval, send: (msg: object) => void, input: FindingsScreen }} props */
function FindingsForm({ approval, send, input }) {
  const settled = Boolean(approval.settled);
  const [answers, setAnswers] = useState(/** @type {Record<string, string>} */ ({}));
  const [change, setChange] = useState("");
  const [invalid, setInvalid] = useState(/** @type {string[]} */ ([]));
  /** @type {import("react").RefObject<Record<string, HTMLDivElement | null>>} */
  const blocks = useRef({});
  const findings = input.findings ?? [];
  const dropped = input.dropped ?? [];

  /** @param {string[]} ids @param {string} v */
  const pick = (ids, v) => {
    setAnswers((a) => ({ ...a, ...Object.fromEntries(ids.map((id) => [id, v])) }));
    setInvalid((keys) => keys.filter((k) => !ids.some((id) => k === `a:${id}`)));
  };

  const read = () => {
    /** @type {DraftAnswer} */
    const draft = { findings: { ...answers } };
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
      <div className="form-options design-groups">
        {SERIOUS.filter((s) => findings.some((f) => f.serious === s)).flatMap((s) =>
          GROUP_WORDS.map(([v, word]) => (
            <button
              key={`${s}:${v}`}
              type="button"
              className="btn ghost"
              disabled={settled}
              onClick={() => {
                pick(
                  findings.filter((f) => f.serious === s).map((f) => f.id),
                  v,
                );
              }}
            >
              {`${word} all ${s}`}
            </button>
          )),
        )}
      </div>
      {findings.map((f) => (
        <FindingBlock
          key={f.id}
          f={f}
          value={answers[f.id]}
          invalid={invalid.includes(`a:${f.id}`)}
          disabled={settled}
          blockRef={(node) => {
            blocks.current[`a:${f.id}`] = node;
          }}
          onPick={(v) => {
            pick([f.id], v);
          }}
        />
      ))}
      {dropped.length ? <DroppedFold head={`${dropped.length} dropped`} dropped={dropped} /> : null}
      <div
        className={invalid.includes("change") ? "form-field invalid" : "form-field"}
        ref={(node) => {
          blocks.current.change = node;
        }}
      >
        <label className="form-label">What to change</label>
        <textarea
          className="form-input"
          rows={3}
          value={change}
          disabled={settled}
          onChange={(e) => {
            setChange(e.target.value);
            setInvalid((keys) => keys.filter((k) => k !== "change"));
          }}
        />
      </div>
      <DesignActions approval={approval} send={send} label="Submit" values={read} />
    </div>
  );
}

/** Screen "findings", including the two short screens of design.js:244-256.
 * @param {{ approval: Approval, send: (msg: object) => void, input: FindingsScreen }} props */
export default function DesignFindings({ approval, send, input }) {
  const findings = input.findings ?? [];
  const dropped = input.dropped ?? [];
  if (!findings.length && dropped.length) {
    return (
      <div className="approval-body design">
        <DroppedFold head={`0 kept, ${dropped.length} dropped`} dropped={dropped} />
        <DesignActions
          approval={approval}
          send={send}
          label="OK"
          values={() => ({ noneKeptOk: true })}
        />
      </div>
    );
  }
  if (!findings.length) {
    return (
      <div className="approval-body design">
        <div className="form-desc">Codex found nothing to change.</div>
        <DesignActions
          approval={approval}
          send={send}
          label="Continue"
          values={() => ({ findings: {} })}
        />
      </div>
    );
  }
  return <FindingsForm approval={approval} send={send} input={input} />;
}
