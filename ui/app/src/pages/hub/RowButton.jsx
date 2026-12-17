// One button of a hub row (the row's Open, Start, Stop, Go idle/Continue, New session and each session's Open, Stop):
// its idle or busy text, blocked through blockedOf (row-ops.js), and a click that starts the
// request through the row's `run`. `control` is the button's unique data-control inside the row
// (App.jsx useRefocus finds it again by it); `pressed` false keeps the idle text on a kind that runs.
// With `icon` the button draws the icon; its text stays in the aria-label, the title and a hidden span.

import { blockedOf } from "./row-ops.js";
import Icon from "./icons.jsx";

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
 *   icon?: import("./icons.jsx").IconName,
 * }} props */
export default function RowButton(props) {
  const { kind, call, variant, rowId, busy, stale, run, label } = props;
  const { control = kind, pressed = true, onPress, icon } = props;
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
      title={icon ? text : undefined}
      aria-busy={active || undefined}
      aria-disabled={blocked || undefined}
      onClick={() => {
        if (blocked) return;
        onPress?.();
        run(rowId, kind, call);
      }}
    >
      {icon ? (
        <>
          <Icon name={icon} />
          <span className="visually-hidden">{text}</span>
        </>
      ) : (
        text
      )}
    </button>
  );
}
