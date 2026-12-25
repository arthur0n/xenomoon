// What the owner sees for an agent's name: one copy for the page (ui/app/src/core/agents.js) and
// the server, which writes the chat banners that name an agent once, so a live and a reloaded chat
// show the same words (#176). Pure.

/** Strip "namespace:" prefix from a plugin-namespaced agent id.
 *  "xenomoon:game-designer" → "game-designer", "hermes" → "hermes"
 * @param {string} name @returns {string} */
export function stripNs(name) {
  if (!name) return name;
  const i = name.indexOf(":");
  return i === -1 ? name : name.slice(i + 1);
}

// Display-name map: identifier -> what the user sees. The naming CONVENTION does the
// distinguishing (no brand prefix — the app itself is the brand):
//   • framework agents (namespaced xenomoon:*/xenomoon-<domain>:*) → plain role name;
//   • PROJECT-local agents (bare names from <project>/.claude/agents/, convention
//     `p-<name>`) → "Project · <Name>", so the user always knows whose agent is talking;
//   • externals keep their vendor prefix ("Hermes: Researcher").
// Pure UI flavor — SDK identifiers (subagent_type) and filenames stay literal.
/** @type {Record<string, string>} */
const DISPLAY = {
  main: "Hive",
  "junior-analyst": "Junior Analyst",
  "senior-analyst": "Senior Analyst",
  "product-owner": "Product Owner",
  developer: "Developer",
  researcher: "Researcher",
  debrief: "Debrief",
  tester: "Tester",
  reviewer: "Reviewer",
  "uat-runner": "UAT Runner",
  "handoff-summarizer": "Handoff",
  hermes: "Hermes: Researcher",
  codex: "Codex: Reviewer",
  "claude-reviewer": "Claude: Reviewer",
  "codex-rescue": "Codex: Rescue",
  kimi: "Kimi: Coder",
  publish: "Publish",
};

/** @param {string} name @returns {string} */
export function agentLabel(name) {
  if (!name) return name;
  const hadNs = name.includes(":");
  const bare = stripNs(name);
  if (DISPLAY[name]) return DISPLAY[name];
  if (DISPLAY[bare]) return DISPLAY[bare];
  const titled = bare
    .replace(/^p-/, "")
    .replace(/-/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  // Namespaced-but-unmapped = a framework/pack agent (plain role). Bare or `p-` = the
  // PROJECT's own agent — marked so the user knows whose agent is talking.
  return hadNs && !bare.startsWith("p-") ? titled : `Project · ${titled}`;
}
