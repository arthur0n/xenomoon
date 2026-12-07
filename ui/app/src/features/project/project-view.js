// Pure rules of the side panel's last section (Promote / Design / Agents / Skills / Tokens) for
// the React page. Mirrors ui/client/features/project/project-tree.js and
// ui/client/features/promotions/promotions.js (rules there live inside DOM modules, so the
// small pure parts are copied here as data).
import { agentLabel, agentInitial } from "../../../../client/features/agents/agents.js";
import { homePath } from "../../../../client/features/project/header-text.js";

/** @typedef {import("../../../../lib/types.js").ProjectState} ProjectState */
/** @typedef {import("../../../../lib/types.js").Promotion} Promotion */
/** @typedef {import("../../../../lib/types.js").DesignDoc} DesignDoc */
/** @typedef {import("../../../../lib/types.js").AgentEntry} AgentEntry */

export const TAB_KEY = "xenomoon-side-tab";
/** Every selectable tab of the section; a stale value falls back to "promote". */
export const TABS = new Set(["promote", "assets", "agents", "skills", "tokens"]);
/** Tabs that render into the project pane (the rest: the promotions pane). */
export const PROJECT_TABS = new Set(["assets", "agents", "skills", "tokens"]);

/** Starter prompts for the "+ new …" buttons. */
export const NEW_PROMPTS = {
  agents:
    "create a new agent for this project: interview me about its purpose, " +
    "when it should run, and which tools it needs — then write .claude/agents/<name>.md",
  skills:
    "create a new skill for this project: interview me about the procedure " +
    "it encodes and its verification gate — then write .claude/skills/<name>/SKILL.md",
};

/** @type {Record<string, string>} */
export const STATUS_LABEL = {
  requested: "wants promoting",
  approved: "approved · ready to promote",
  rejected: "rejected",
  promoted: "promoted ✓",
};

/** The start tab from a storage-like object; missing, unknown or throwing → "promote".
 * @param {{ getItem(key: string): string | null } | null | undefined} storage @returns {string} */
export function startTab(storage) {
  try {
    const saved = storage?.getItem(TAB_KEY) ?? "promote";
    return TABS.has(saved) ? saved : "promote";
  } catch {
    return "promote";
  }
}

/** Save the tab; a throwing storage is swallowed.
 * @param {{ setItem(key: string, value: string): void } | null | undefined} storage @param {string} tab */
export function saveTab(storage, tab) {
  try {
    storage?.setItem(TAB_KEY, tab);
  } catch {}
}

/** Which pane shows for a tab. @param {string} tab @returns {"promotions" | "project"} */
export function paneFor(tab) {
  return PROJECT_TABS.has(tab) ? "project" : "promotions";
}

/** @param {number} n @returns {string} */
const countText = (n) => (n ? String(n) : "");

/** Tab count captions ("" for 0 or an unknown project).
 * @param {ProjectState | null} s @returns {{ design: string, agents: string, skills: string }} */
export function tabCounts(s) {
  if (!s) return { design: "", agents: "", skills: "" };
  return {
    design: countText(s.designDocs.length),
    agents: countText(s.agents.length),
    skills: countText(s.skills.length),
  };
}

/** The live promotions (requested or approved), order kept.
 * @param {readonly Promotion[]} items @returns {Promotion[]} */
export function livePromotions(items) {
  return items.filter((p) => p.status === "requested" || p.status === "approved");
}

/** Pending-request count text for the Promote tab ("" for 0).
 * @param {readonly Promotion[]} live @returns {string} */
export function pendingText(live) {
  return countText(live.filter((p) => p.status === "requested").length);
}

/** Whether the empty line shows. @param {readonly Promotion[]} live @returns {boolean} */
export function showEmpty(live) {
  return live.length === 0;
}

/** One promotion row as data.
 * @param {Promotion} p */
export function promoRow(p) {
  /** @type {"decide" | "run" | null} */
  const action = p.status === "requested" ? "decide" : p.status === "approved" ? "run" : null;
  return {
    className: `promo-row status-${p.status}`,
    kind: p.kind.replace(/s$/, ""),
    name: p.name,
    reason: p.reason,
    statusText: STATUS_LABEL[p.status] ?? p.status,
    action,
  };
}

/** @param {string} id @param {"approved" | "rejected"} decision */
export function decideMessage(id, decision) {
  return { type: "promotion_decide", id, decision };
}

/** @param {string} id */
export function runMessage(id) {
  return { type: "promotion_run", id };
}

/** A unique, stable React key for each row, in list order: the name itself when no earlier row took
 * that text, else the name plus the lowest number from 2 whose text is still free (`codex#2`).
 * Unique because every key is checked against all keys made before it; stable because it is a pure
 * function of the list.
 * @param {readonly string[]} names @returns {string[]} */
export function rowKeys(names) {
  /** @type {Set<string>} */
  const taken = new Set();
  return names.map((n) => {
    let key = n;
    for (let k = 2; taken.has(key); k += 1) key = `${n}#${k}`;
    taken.add(key);
    return key;
  });
}

/** @param {DesignDoc} d @returns {{ path: string, desc: string, ref: string }} */
export function designRow(d) {
  return { path: d.path, desc: `— ${d.title}`, ref: `@${d.path}` };
}

/** @param {AgentEntry} a @returns {{ name: string, label: string, sigil: string, desc: string }} */
export function agentRow(a) {
  return {
    name: a.name,
    label: agentLabel(a.name),
    sigil: agentInitial(a.name),
    desc: a.model ? `${a.name} · ${a.model}` : a.name,
  };
}

/** Banner lines for a project that is not found, or null when found.
 * @param {ProjectState} s */
export function bannerLines(s) {
  if (s.found) return null;
  return {
    title: "No project here yet.",
    path: `Looking in: ${homePath(s.dir)}`,
    hint: "Point the framework at your project (it only reads it — it stays in its own repo):",
    code: [
      "npm run install-project -- /path/to/your/project",
      "# in the framework install; then start it from the hub (npm run hub), or one-off: npm start /path/to/your/project",
    ],
  };
}
