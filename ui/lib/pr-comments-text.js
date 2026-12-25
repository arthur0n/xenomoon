// The review-comments table (#165, FlowState.comments) as the owner reads it: per comment one bold
// line and a flat `-` list (the markdown subset has no tables and no nested lists). Pure.

/** @typedef {import("./types.js").CommentsRecord} CommentsRecord */
/** @typedef {import("./types.js").CommentRow} CommentRow */

/** The most characters of a comment body a row keeps as its excerpt. */
export const EXCERPT_MAX = 120;

/** A comment body as one short line: whitespace folded, cut to EXCERPT_MAX characters.
 * @param {string} body @returns {string} */
export function commentExcerpt(body) {
  const line = String(body).replace(/\s+/g, " ").trim();
  return line.length > EXCERPT_MAX ? `${line.slice(0, EXCERPT_MAX - 1)}…` : line;
}

/** One row: bold line, then the flat list; the second verdict is labelled by the row's own
 * `reviewer` (#272, Codex off), "Codex" when the row has none (every older row).
 * @param {CommentRow} r @returns {string} */
function rowText(r) {
  const where = r.line === null || r.line === undefined ? r.path : `${r.path}:${r.line}`;
  const excerpt = commentExcerpt(r.excerpt ?? "").replace(/\*/g, "\\*");
  const head = `**PR #${r.pr} · ${where} · ${r.author}**${excerpt ? ` — ${excerpt}` : ""}`;
  return [
    head,
    `- on PR: ${r.onPr}`,
    `- in code: ${r.inCode}`,
    `- fresh agent: ${r.fresh}`,
    `- ${r.reviewer ?? "Codex"}: ${r.codex}`,
    `- fix: ${r.fix}`,
    ...(r.incomplete ? [`- incomplete: ${r.incomplete}`] : []),
  ].join("\n");
}

/** The saved table as markdown: one block per row, blocks apart by a blank line.
 * @param {CommentsRecord | null | undefined} comments @returns {string} */
export function prCommentsText(comments) {
  const rows = comments?.rows ?? [];
  if (rows.length === 0) return "No unresolved review comments on the issue's open pull requests.";
  return rows.map(rowText).join("\n\n");
}
