// The Design card's "findings" screen: the owner answers each kept
// Codex finding (change the design or leave it), per finding or per seriousness group; the dropped
// findings sit behind a toggle. Rules come from design-rules.js; the draft lives in component state.
import { useRef, useState } from "react";
import { cardView } from "./card-view.js";
import { choiceOnWords } from "./card-rules.js";
import { findingsScreen, missingAnswer, typedOnly } from "./design-rules.js";
import { Choice, DesignActions, Labelled } from "./DesignCard.jsx";
import OptionTradeOff from "../../components/OptionTradeOff.jsx";

/** @typedef {import("../../core/state.js").Approval} Approval */
/** @typedef {import("../../../../lib/types.js").DesignScreen} DesignScreen */
/** @typedef {Extract<DesignScreen, { screen: "findings" }>} FindingsScreen */
/** @typedef {FindingsScreen["findings"][number]} Finding */
/** @typedef {NonNullable<FindingsScreen["dropped"]>} Dropped */
/** @typedef {import("./design-rules.js").DraftAnswer} DraftAnswer */

const SERIOUS = ["must fix", "should fix", "small"];
const FINDING_OPTIONS = /** @type {Array<[string, string]>} */ ([
  ["change", "Change the design"],
  ["leave", "Leave it"],
]);
const GROUP_WORDS = /** @type {Array<[string, string]>} */ ([
  ["change", "Change"],
  ["leave", "Leave"],
]);

/** The agent's view of a finding; nothing on an input without a view.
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

/** "Reviewed by Claude <model>" when the Claude reviewer did the attack (Codex off, #272), so an
 * Opus review is visible; nothing when Codex did. @param {{ reviewer?: string }} props */
function ReviewerLine({ reviewer }) {
  if (!reviewer) return null;
  return <div className="form-desc design-reviewer">{`Reviewed by ${reviewer}`}</div>;
}

/** Who did the attack, as the labels name it: "Claude" when the screen carries a reviewer (#272),
 * else "Codex", as before. @param {{ reviewer?: string }} input @returns {string} */
const attacker = (input) => (input.reviewer ? "Claude" : "Codex");

/** The dropped findings behind a toggle. @param {{ head: string, dropped: Dropped }} props */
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

/** One kept finding; `who` names the reviewer. @param {{ f: Finding, who: string,
 * value: string | undefined, invalid: boolean, disabled: boolean,
 * blockRef: (node: HTMLDivElement | null) => void, onPick: (v: string) => void }} props */
function FindingBlock({ f, who, value, invalid, disabled, blockRef, onPick }) {
  return (
    <div className={invalid ? "design-block invalid" : "design-block"} ref={blockRef}>
      <span className="design-badge" data-serious={f.serious}>
        {f.serious}
      </span>
      <Labelled label="What is wrong" text={f.wrong} />
      <Labelled label="What would happen" text={f.happens} />
      <Labelled label={`What ${who} suggests`} text={f.suggests} />
      <OptionTradeOff upside={f.upside} downside={f.downside} />
      <ViewLine f={f} />
      <details className="design-original">
        <summary>{`${who}'s own text`}</summary>
        <div className="design-text">{f.original}</div>
      </details>
      <Choice options={FINDING_OPTIONS} value={value} disabled={disabled} onPick={onPick} />
    </div>
  );
}

/** The full findings screen: group buttons, finding blocks, dropped fold, "What to change", actions.
 * @param {{ approval: Approval, send: (msg: object) => void, input: FindingsScreen }} props */
function FindingsForm({ approval, send, input }) {
  const locked = cardView(approval).locked;
  const [answers, setAnswers] = useState(/** @type {Record<string, string>} */ ({}));
  const [change, setChange] = useState("");
  const [action, setAction] = useState(/** @type {string | null} */ (null));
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
      <ReviewerLine reviewer={input.reviewer} />
      <div className="form-options design-groups">
        {SERIOUS.filter((s) => findings.some((f) => f.serious === s)).flatMap((s) =>
          GROUP_WORDS.map(([v, word]) => (
            <button
              key={`${s}:${v}`}
              type="button"
              className="btn ghost"
              disabled={locked}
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
          who={attacker(input)}
          value={answers[f.id]}
          invalid={invalid.includes(`a:${f.id}`)}
          disabled={locked}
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
          disabled={locked}
          onChange={(e) => {
            setChange(e.target.value);
            setInvalid((keys) => keys.filter((k) => k !== "change"));
          }}
        />
      </div>
      <DesignActions
        approval={approval}
        send={send}
        values={read}
        words={change}
        pick={action}
        onPick={setAction}
      />
    </div>
  );
}

/** A short findings screen's words box (#288): what its Other sends; the Design must then be
 * approved again. @param {{ value: string, disabled: boolean, onChange: (v: string) => void }} props */
function OtherWords({ value, disabled, onChange }) {
  return (
    <div className="form-field">
      <label className="form-label">Your words (Other)</label>
      <textarea
        className="form-input"
        rows={2}
        value={value}
        disabled={disabled}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      />
    </div>
  );
}

/** Screen "findings", including the two short screens.
 * @param {{ approval: Approval, send: (msg: object) => void, input: FindingsScreen }} props */
export default function DesignFindings({ approval, send, input }) {
  const screen = findingsScreen(input);
  if (screen.kind === "form") return <FindingsForm approval={approval} send={send} input={input} />;
  return <ShortScreen approval={approval} send={send} input={input} screen={screen} />;
}

/** The two short findings screens ("0 kept, N dropped" and "found nothing"): the button, and Other
 * with its words box (#288). @param {{ approval: Approval, send: (msg: object) => void,
 * input: FindingsScreen, screen: Exclude<ReturnType<typeof findingsScreen>, { kind: "form" }> }} props */
function ShortScreen({ approval, send, input, screen }) {
  const [words, setWords] = useState("");
  const [pick, setPick] = useState(/** @type {string | null} */ (null));
  /** @param {string} v */
  const onWords = (v) => {
    // #304: words typed here select Other; OK or Continue waits while they are typed.
    setWords(v);
    setPick((p) => choiceOnWords(p, v));
  };
  return (
    <div className="approval-body design">
      <ReviewerLine reviewer={input.reviewer} />
      {screen.kind === "noneKept" ? (
        <DroppedFold head={screen.head} dropped={input.dropped ?? []} />
      ) : (
        <div className="form-desc">{`${attacker(input)} found nothing to change.`}</div>
      )}
      <OtherWords value={words} disabled={cardView(approval).locked} onChange={onWords} />
      <DesignActions
        approval={approval}
        send={send}
        ok={{ label: screen.label, values: screen.values }}
        words={words}
        pick={pick}
        onPick={setPick}
      />
    </div>
  );
}
