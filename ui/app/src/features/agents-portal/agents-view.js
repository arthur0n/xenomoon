// Pure rules of the external ("paid") agents on the React page: the side-panel strip and
// the Settings cards. Mirrors ui/client/features/agents-portal/paid-agents.js + portal.js
// (DOM modules, so the rules are copied, not imported). A card's values live in a plain
// draft object; these functions build, read and refresh it. No request is made here.

/** @typedef {import("../../../../lib/types.js").AgentPublicDescriptor} AgentDescriptor */
/** @typedef {import("../../../../lib/types.js").AgentField} AgentField */

/** The model select's "type your own id" sentinel entry. */
export const CUSTOM = "__custom__";
/** How many probe-reported models fit in the one-line ✓ verdict. */
const VERDICT_MODELS_SHOWN = 4;

/** One card's editable values.
 * @typedef {{ enabled: boolean, fields: Record<string, string>,
 *   model: { choice: string, custom: string }, roles: Record<string, boolean> }} AgentDraft */
/** @typedef {{ id: string, className: string, title: string | undefined, dotClass: string,
 *   label: string, state: string }} PaidRow */

/** A catalog worth showing: an array with at least one entry (anything else keeps what is shown).
 * @param {unknown} catalog @returns {catalog is AgentDescriptor[]} */
export function catalogUsable(catalog) {
  return Array.isArray(catalog) && catalog.length > 0;
}

/** The strip rows + badge text for a usable catalog. @param {AgentDescriptor[]} agents
 * @returns {{ rows: PaidRow[], badge: string }} */
export function paidStrip(agents) {
  let warns = 0;
  const rows = agents.map((a) => {
    const on = a.status?.enabled === true;
    const problem = on && a.health ? (a.health.caveat ?? a.health.error) : undefined;
    if (problem) warns++;
    const roles = a.status?.roles;
    return {
      id: a.id,
      className: `paid-agent-row${on ? " on" : ""}${problem ? " warn" : ""}`,
      title: problem === "" ? undefined : problem,
      dotClass: `dot${on ? (problem ? " warn" : "") : " idle"}`,
      label: a.label,
      state: on
        ? problem
          ? "⚠ needs attention"
          : roles?.length
            ? roles.join(" · ")
            : "active"
        : "off",
    };
  });
  const onCount = agents.filter((a) => a.status?.enabled === true).length;
  return { rows, badge: `${onCount}/${agents.length}${warns ? " ⚠" : ""}` };
}

/** One-line verdict for a check result.
 * @param {{ ok?: boolean, caveat?: string, error?: string, models?: string[], version?: string, authMode?: string }} r
 * @returns {{ tone: "ok" | "bad", text: string }} */
export function verdictText(r) {
  if (r.ok && r.caveat) return { tone: "bad", text: `⚠ ${r.caveat}` };
  if (r.ok) {
    const models = r.models?.length
      ? ` — models: ${r.models.slice(0, VERDICT_MODELS_SHOWN).join(", ")}`
      : "";
    const ver = r.version ? ` — v${r.version}` : "";
    const mode = r.authMode ? ` (${r.authMode})` : "";
    return { tone: "ok", text: `✓ Ready${ver}${mode}${models}` };
  }
  return { tone: "bad", text: `✗ ${r.error ?? "Not ready."}` };
}

/** The saved string value behind a field key ("" when unset/not a string).
 * @param {AgentDescriptor["status"]} status @param {string} key */
export function statusText(status, key) {
  const v = status[key];
  return typeof v === "string" ? v : "";
}

/** The first draft of a card from its descriptor. @param {AgentDescriptor} d @returns {AgentDraft} */
export function initialDraft(d) {
  /** @type {Record<string, string>} */
  const fields = {};
  const model = { choice: CUSTOM, custom: "" };
  for (const f of d.fields) {
    const saved = statusText(d.status, f.key);
    if (f.type === "select") {
      const known = (d.status.models ?? []).includes(saved);
      model.choice = known ? saved : CUSTOM;
      model.custom = known ? "" : saved;
    } else {
      fields[f.key] = f.secret ? "" : saved;
    }
  }
  /** @type {Record<string, boolean>} */
  const roles = {};
  for (const role of d.roles) roles[role] = d.status.roles.includes(role);
  return { enabled: d.status.enabled, fields, model, roles };
}

/** How one field row looks. @param {AgentDescriptor} d @param {AgentField} f @param {AgentDraft} draft */
export function fieldView(d, f, draft) {
  const base = { key: f.key, label: f.label, note: f.note };
  if (f.type === "select") {
    const models = d.status.models ?? [];
    return {
      ...base,
      kind: /** @type {const} */ ("select"),
      placeholder: "custom model id, e.g. provider/model-name",
      options: [
        ...models.map((id) => ({ value: id, text: id })),
        { value: CUSTOM, text: "custom…" },
      ],
      showCustom: draft.model.choice === CUSTOM,
    };
  }
  const placeholder =
    f.secret && d.status.hasKey ? "key saved — leave blank to keep it" : (f.placeholder ?? "");
  return {
    ...base,
    kind: f.type === "password" ? /** @type {const} */ ("password") : /** @type {const} */ ("text"),
    placeholder,
    options: [],
    showCustom: false,
  };
}

/** The roles row shows only when the agent has more than one role. @param {AgentDescriptor} d */
export function showRoles(d) {
  return d.roles.length > 1;
}

/** The install block's texts, or null when the agent has none. @param {AgentDescriptor} d */
export function installView(d) {
  if (!d.install) return null;
  return {
    summary: `${d.install.summary} ▾`,
    intro: d.install.intro,
    code: d.install.code,
    after: d.install.after + (d.runbook ? ` Full runbook: ${d.runbook}.` : ""),
  };
}

/** The card head. @param {AgentDescriptor} d */
export function cardHead(d) {
  return { label: d.label, blurb: ` — ${d.blurb} `, docHref: d.docHref };
}

/** The check body: text and password inputs only, trimmed (selects skipped, as the old page).
 * @param {AgentDescriptor} d @param {AgentDraft} draft */
export function checkBody(d, draft) {
  /** @type {Record<string, string>} */
  const body = {};
  for (const f of d.fields) {
    if (f.type !== "select") body[f.key] = (draft.fields[f.key] ?? "").trim();
  }
  return body;
}

/** The /api/settings block of one card (blank secret omitted).
 * @param {AgentDescriptor} d @param {AgentDraft} draft */
export function cardSettings(d, draft) {
  /** @type {Record<string, unknown>} */
  const block = { enabled: draft.enabled };
  for (const f of d.fields) {
    const value =
      f.type === "select"
        ? draft.model.choice === CUSTOM
          ? draft.model.custom.trim()
          : draft.model.choice.trim()
        : (draft.fields[f.key] ?? "").trim();
    if (!f.secret || value) block[f.key] = value;
  }
  block.roles = showRoles(d)
    ? d.roles.filter((role) => draft.roles[role] === true)
    : d.defaultRoles;
  return block;
}

/** The whole /api/settings payload keyed by agent id.
 * @param {AgentDescriptor[]} descs @param {Record<string, AgentDraft>} drafts */
export function agentSettings(descs, drafts) {
  /** @type {Record<string, Record<string, unknown>>} */
  const payload = {};
  for (const d of descs) {
    const draft = drafts[d.id];
    if (draft) payload[d.id] = cardSettings(d, draft);
  }
  return payload;
}

/** The draft after Set up: each non-secret text/password input takes the fresh saved value
 * when it is non-empty (typed text is overwritten, as the old page); secrets and the select
 * stay. @param {AgentDescriptor} fresh @param {AgentDraft} draft @returns {AgentDraft} */
export function refreshCardFields(fresh, draft) {
  const fields = { ...draft.fields };
  for (const f of fresh.fields) {
    if (f.secret || f.type === "select" || !(f.key in fields)) continue;
    const value = statusText(fresh.status, f.key);
    if (value) fields[f.key] = value;
  }
  return { ...draft, fields };
}
