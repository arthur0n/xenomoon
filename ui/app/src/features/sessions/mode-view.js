// The tool-approval mode select's DOM-free rules: it shows only the policy the server confirmed
// (the store's, set by the server's `policy` echo) and is disabled while the connection is not
// open, so no pick is queued behind a closed socket.

/** The three options, value and label (index.html:63-67). */
export const MODE_OPTIONS = /** @type {const} */ ([
  ["ask", "Ask each tool"],
  ["edits", "Ask for edits only"],
  ["all", "Auto-approve all"],
]);

/** The title while the connection is not open. */
export const RECONNECTING_TITLE = "Reconnecting — the mode can be changed once connected";

/** @param {string} value @returns {boolean} */
const isMode = (value) => MODE_OPTIONS.some(([v]) => v === value);

/**
 * @param {{ policy: string, open: boolean }} input
 * @returns {{ value: string, disabled: boolean, title: string | undefined }}
 */
export function modeView({ policy, open }) {
  return {
    value: isMode(policy) ? policy : "ask",
    disabled: !open,
    title: open ? undefined : RECONNECTING_TITLE,
  };
}

/** The message a pick sends, or null for a value outside the three.
 * @param {string} value @returns {{ type: "policy", value: string } | null} */
export const pickMessage = (value) => (isMode(value) ? { type: "policy", value } : null);
