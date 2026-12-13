// One button of a hub row (the row's Open, Start, Stop and each session's Open, Stop, New session):
// its idle or busy text, blocked through blockedOf (row-ops.js), and a click that starts the
// request through the row's `run`. `control` is the button's unique data-control inside the row
// (App.jsx useRefocus finds it again by it); `pressed` false keeps the idle text on a kind that runs.

import { blockedOf } from "./row-ops.js";

/** @typedef {import("./hub-api.js").RowResult} RowResult */
/** @typedef {import("./row-ops.js").Busy} Busy */

/** @type {Record<Busy, [string, string]>} [idle text, busy text] */
const BUTTON_TEXT = {
  start: ["Start", "Starting…"],
  stop: ["Stop", "Stopping…"],
  idle: ["Go idle", "Going idle…"],
  continue: ["Continue", "Continuing…"],
  open: ["Open", "Opening…"],
  "session-open": ["Open", "Opening…"],
  "session-new": ["New session", "Opening…"],
  "session-stop": ["Stop", "Stopping…"],
};

/**
 * @param {{
 *   kind: Busy,
 *   call: () => Promise<RowResult>,
 *   variant: string,
 *   rowId: string,
 *   busy: Busy | null,
 *   stale: boolean,
 *   run: (id: string, kind: Busy, call: () => Promise<RowResult>) => boolean,
 *   label: (text: string) => string,
 *   control?: string,
 *   pressed?: boolean,
 *   onPress?: () => void,
 * }} props */
export default function RowButton(props) {
  const { kind, call, variant, rowId, busy, stale, run, label } = props;
  const { control = kind, pressed = true, onPress } = props;
  const [idle, working] = BUTTON_TEXT[kind];
  const active = busy === kind && pressed;
  const text = active ? working : idle;
  const blocked = blockedOf(busy, kind, stale);
  return (
    <button
      type="button"
      className={`btn ${variant}`}
      data-control={control}
      aria-label={label(text)}
      aria-busy={active || undefined}
      aria-disabled={blocked || undefined}
      onClick={() => {
        if (blocked) return;
        onPress?.();
        run(rowId, kind, call);
      }}
    >
      {text}
    </button>
  );
}
