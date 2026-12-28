// The text rules of agents-lint: an agent or skill text must not order an action that the agent's
// tool list or a hook refuses. Narrow, literal patterns; `\s+` lets a phrase cross a line break.
//   findSkillLoads — load/invoke a named skill, without the `Skill` tool and without the preload
//   findFileWrites — write a report or a file to a path, with neither `Write` nor `Edit`
//   findRawLabels  — `gh issue edit … --add-label|--remove-label`, `gh label …` (a hook refuses it)
// An order right after "never", "not" or "don't" is a ban and passes. Not seen: a skill named
// without backticks or without the word "skill", a label step that names no command, a write told
// in other words, and what a dispatch brief says.

/** @typedef {{ line: number, what: string }} TextHit */

const NOT_BANNED = String.raw`(?<!\b(?:never|not|don't)\s+(?:run\s+)?[\`*]*)`;
const NAME = String.raw`\`(?:xenomoon:)?([a-z0-9-]+)\``;
const FILE = String.raw`\`[^\`\s]*(?:/|\.(?:md|json|txt))[^\`\s]*\``;

const SKILL_LOADS = [
  String.raw`\b(?:load|invoke)\s+(?:the\s+)?${NAME}\s+skill\b`,
  String.raw`\b(?:load|invoke)\s+the\s+skill\s+${NAME}`,
  String.raw`${NAME}\s+skill,\s+(?:load|invoke)\s+it\b`,
];
const FILE_WRITES = [
  String.raw`\bwrite\s+(?:a|the|your)\s+(?:full\s+)?report(?:\s+file\b|\**\s+to\s+(?:disk\b|the\s+handoff\s+path\b|${FILE}))`,
  String.raw`\b(?:write|save)\s+(?:a|the|your)\s+(?:[\w-]+\s+){1,4}to\s+${FILE}`,
  String.raw`\b(?:write|create)\s+(?:a|the)\s+file\s+${FILE}`,
];
const RAW_LABELS = [
  String.raw`\bgh\s+issue\s+edit\b[^\`]{0,200}?--(?:add|remove)-label\b`,
  String.raw`\bgh\s+label\s+[a-z]+`,
];

/** Every match of the patterns, one per start, in text order.
 * @param {string} text @param {string[]} patterns @returns {TextHit[]} */
function find(text, patterns) {
  /** @type {Map<number, string>} */
  const at = new Map();
  for (const p of patterns)
    for (const m of text.matchAll(new RegExp(NOT_BANNED + p, "gi")))
      if (!at.has(m.index)) at.set(m.index, m[1] ?? m[0].replace(/\s+/g, " "));
  return [...at]
    .sort(([a], [b]) => a - b)
    .map(([index, what]) => ({ line: text.slice(0, index).split("\n").length, what }));
}

/** @param {string} body @param {{ tools: string[], skills: string[] }} agent @returns {TextHit[]} */
export function findSkillLoads(body, { tools, skills }) {
  if (tools.includes("Skill")) return [];
  return find(body, SKILL_LOADS).filter((h) => !skills.includes(h.what));
}

/** @param {string} text @param {{ tools: string[] }} agent @returns {TextHit[]} */
export function findFileWrites(text, { tools }) {
  return tools.includes("Write") || tools.includes("Edit") ? [] : find(text, FILE_WRITES);
}

/** @param {string} text @returns {TextHit[]} */
export function findRawLabels(text) {
  return find(text, RAW_LABELS);
}
