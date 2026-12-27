// The buttons of a permission card, sent by the server in the card's message (`buttons`); the page
// draws exactly these. "always" is offered only where an answer is remembered: the generic card of
// the session's approver (it adds the tool to the session's allowed set) and Kimi's card (Kimi keeps
// it). Every consequential card (push, merge, packages, spend, migration, branch creation) and the
// image-read card answer one call only.

import { parseIssueRef } from "./issue-ref.js";

/** @typedef {import("./types.js").PermissionButton} PermissionButton */

/** @type {readonly PermissionButton[]} */
export const ONCE_BUTTONS = Object.freeze(["once", "deny"]);

/** @type {readonly PermissionButton[]} */
export const ALWAYS_BUTTONS = Object.freeze(["once", "always", "deny"]);

/** The owner pass tool (#173): its permission card is drawn by its own view (PassCard.jsx), never
 * the shortened command view, and answers with these two buttons only. */
export const PASS_TOOL = "mcp__ui__pass";

/** The owner's own words on a permission or pass card (#288 Other: `{ allow: false, values: { words } }`),
 * trimmed, or "". Words are always a no: nothing is approved by them.
 * @param {import("./types.js").Reply | undefined} reply @returns {string} */
export const ownerWords = (reply) => {
  const w = reply?.values?.words;
  return typeof w === "string" ? w.trim() : "";
};

/** A refusal with the owner's words of an Other answer appended (#288), so the agent acts on them.
 * @param {string} message @param {string} words @returns {string} */
export const withOwnerWords = (message, words) =>
  words
    ? `${message}\n\nThe owner answered Other: nothing is approved. His words are his answer; act on them: ${words}`
    : message;

/** The project issue of a pass (#239: it is optional), or 0 when there is none: only a positive
 * safe whole number counts (as a number, also when sent as text), or a repo key `x#12` (as text,
 * #265), so a card never shows "#NaN", an empty "#" or a neighbouring issue. One rule
 * (parseIssueRef) for the server's answer, the chat card and the side card.
 * @param {unknown} issue @returns {number | string} */
export const passIssue = (issue) => {
  const ref = typeof issue === "number" || typeof issue === "string" ? parseIssueRef(issue) : null;
  if (!ref) return 0;
  return ref.repo ? ref.key : Number(ref.number);
};
