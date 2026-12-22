// Per-agent color. A curated, well-separated palette assigned on first
// appearance (stable per page load), so several agents running at once stay
// visually distinct — the old hue-hash often put different agents on
// near-identical hues. `main` keeps the bronze accent.
import { agentLabel, stripNs } from "../../../lib/agent-label.js";

/** Distinct on-theme hues that skip the green band entirely — warm bronzes
 *  and cold steels, the two poles of the emblem. @type {string[]} */
const PALETTE = [
  "oklch(0.79 0.12 60)", // amber-orange
  "oklch(0.81 0.12 90)", // moon gold
  "oklch(0.76 0.085 195)", // teal steel
  "oklch(0.78 0.1 225)", // sky steel
  "oklch(0.74 0.12 262)", // blue
  "oklch(0.74 0.13 300)", // violet
  "oklch(0.74 0.15 340)", // magenta
  "oklch(0.71 0.16 25)", // iron red
];

/** name -> assigned color, in first-seen order. @type {Map<string, string>} */
const assigned = new Map();
let nextIdx = 0;

// Fixed identity colors for the known cast. A given Xenomoon reads as the SAME
// hue everywhere it appears — chat avatar, activity log, running strip, and the
// task board's owner stamp — so you can track one agent across panels by color
// alone. Hues are pulled from PALETTE above so the cast stays on-theme; only
// the casting is opinionated (the Developer works the hot iron, so amber;
// Triage diagnoses, so iron red; …). `main` keeps the bronze accent below.
// Agents outside this map still draw from the rotating PALETTE.
/** @type {Record<string, string>} */
const ROLE_COLOR = {
  "junior-analyst": "oklch(0.74 0.13 300)", // violet — triage: proves the root cause
  "senior-analyst": "oklch(0.70 0.14 320)", // deeper violet — solution: designs the fix
  "product-owner": "oklch(0.78 0.11 200)", // cyan — the interviewer, PRD author
  developer: "oklch(0.79 0.12 60)", // amber — hot iron, the implementer
  researcher: "oklch(0.81 0.12 90)", // moon gold — the library (one research role, mode skills)
  debrief: "oklch(0.72 0.14 25)", // ember red — the retrospective / learning loop
  hermes: "#3b2aff", // electric indigo — the external Hermes researcher (not a Xenomoon)
  kimi: "#10b981", // Moonshot teal — the external Kimi coder (not a Xenomoon)
  "codex-rescue": "#b9c2cc", // silver steel — the external Codex fix-it agent (not a Xenomoon)
  publish: "oklch(0.72 0.12 45)", // copper — the publish tool's live stage line (#200)
};

// The display name (agentLabel) is one copy in ui/lib, shared with the server's chat banners (#176).
export { agentLabel };

/** The avatar/initial for an agent: the first word of its display name that isn't the
 * "Project ·" marker — so "Hive" reads "H" and "Project · Bug Triage" reads "B".
 * @param {string} name @returns {string} */
export function agentInitial(name) {
  const word = agentLabel(name)
    .split(" ")
    .find((w) => w && w !== "Project" && w !== "·");
  return (word ?? agentLabel(name)).charAt(0).toUpperCase();
}

/** The agent's role for tight spots (the task board's owner stamp) — the display name
 * with the "Project ·" marker dropped. @param {string} name @returns {string} */
export function agentRole(name) {
  return agentLabel(name).replace(/^Project\s*·\s*/, "") || agentLabel(name);
}

/** @param {string} name @returns {string} */
export function agentColor(name) {
  if (name === "main") return "var(--accent-text)";
  const bare = stripNs(name);
  if (ROLE_COLOR[bare]) return ROLE_COLOR[bare];
  let color = assigned.get(bare);
  if (!color) {
    color = PALETTE[nextIdx % PALETTE.length] ?? "var(--accent-text)";
    nextIdx++;
    assigned.set(bare, color);
  }
  return color;
}

/** @param {HTMLElement} node @param {string} agent @returns {HTMLElement} */
export function paint(node, agent) {
  node.dataset.agent = stripNs(agent);
  node.style.setProperty("--agent-color", agentColor(agent));
  return node;
}
