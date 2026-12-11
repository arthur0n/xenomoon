// The buttons of a permission card, sent by the server in the card's message (`buttons`); the page
// draws exactly these. "always" is offered only where an answer is remembered: the generic card of
// the session's approver (it adds the tool to the session's allowed set) and Kimi's card (Kimi keeps
// it). Every consequential card (push, merge, packages, spend, migration, branch creation) and the
// image-read card answer one call only.

/** @typedef {import("./types.js").PermissionButton} PermissionButton */

/** @type {readonly PermissionButton[]} */
export const ONCE_BUTTONS = Object.freeze(["once", "deny"]);

/** @type {readonly PermissionButton[]} */
export const ALWAYS_BUTTONS = Object.freeze(["once", "always", "deny"]);
