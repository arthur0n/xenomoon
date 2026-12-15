// What a Settings agent card shows for Test, Sign in and Set up (test, sign in,
// set up) and the Save outcome, with their texts. Requests and
// the catalog load are injected; the card owns its state through onStatus/onOutput. No React here.
import { SAVE_FAILED } from "../../core/format.js";
import { checkBody, verdictText } from "./agents-view.js";

/** @typedef {import("../../../../lib/types.js").AgentPublicDescriptor} AgentDescriptor */
/** @typedef {import("./agents-view.js").AgentDraft} AgentDraft */
/** @typedef {{ tone: "" | "pending" | "ok" | "bad", text: string }} CardStatus */
/**
 * @typedef {object} FlowDeps
 * @property {Pick<import("./agents-requests.js").AgentRequests, "check" | "auth" | "setup">} requests
 * @property {(s: CardStatus) => void} onStatus
 * @property {(text: string) => void} [onOutput] - the trimmed output; "" hides the block
 * @property {() => Promise<AgentDescriptor[] | null>} [loadCatalog]
 * @property {(fresh: AgentDescriptor) => void} [onRefreshed]
 */

/** A JSON object answer, else null (a non-object answer gives null).
 * @param {import("./agents-requests.js").RequestResult} r @returns {Record<string, unknown> | null} */
function answer(r) {
  return r.ok && r.data !== null && typeof r.data === "object"
    ? /** @type {Record<string, unknown>} */ (r.data)
    : null;
}

/** @param {unknown} v */
const text = (v) => (typeof v === "string" ? v : undefined);

/** Probe the agent with the typed values. @param {FlowDeps} deps @param {AgentDescriptor} d @param {AgentDraft} draft */
export async function runTest(deps, d, draft) {
  deps.onStatus({ tone: "pending", text: "Testing…" });
  const r = answer(await deps.requests.check(d.id, checkBody(d, draft)));
  deps.onStatus(
    r
      ? verdictText(r)
      : { tone: "bad", text: "✗ Test failed — is the UI server up to date? (restart it)" },
  );
}

/** The name of the button that asks for the login state and the login command. */
export const AUTH_BUTTON_LABEL = "Show login command";

/** The card line for one login-state answer; green only when logged in.
 * @param {Record<string, unknown>} r @returns {CardStatus} */
export function loginStatus(r) {
  const command = text(r.command) ?? "";
  const message = text(r.message) ?? "";
  switch (r.state) {
    case "logged in":
      return { tone: "ok", text: "✓ logged in" };
    case "logged out":
      return { tone: "bad", text: `✗ logged out — run ${command}` };
    case "unknown":
      return { tone: "bad", text: `✗ login unknown — ${message} — run ${command}` };
    case "not nous":
      return { tone: "", text: "Another provider is set: no Nous login needed." };
    default:
      return { tone: "bad", text: `✗ Login check failed — ${text(r.error) ?? "no answer"}` };
  }
}

/** Show the login state and the login command; nothing is opened or run.
 * @param {FlowDeps} deps @param {AgentDescriptor} d */
export async function runAuth(deps, d) {
  deps.onStatus({ tone: "pending", text: `Checking ${d.label} login…` });
  const r = answer(await deps.requests.auth(d.id, false));
  if (!r) {
    deps.onStatus({ tone: "bad", text: "✗ Login request failed — is the UI server up to date?" });
    return;
  }
  deps.onStatus(loginStatus(r));
}

/** Setup → output → (ok) status, catalog reload, the fresh descriptor handed back, then the
 * non-forced sign-in when the (fresh) agent has one. @param {FlowDeps} deps @param {AgentDescriptor} d */
export async function runSetup(deps, d) {
  deps.onStatus({ tone: "pending", text: `Setting up ${d.label}…` });
  const r = answer(await deps.requests.setup(d.id));
  if (!r) {
    deps.onStatus({ tone: "bad", text: "✗ Setup request failed — is the UI server up to date?" });
    return;
  }
  deps.onOutput?.((text(r.output) ?? "").trim());
  if (!r.ok) {
    const why = text(r.error) ?? "see the output below";
    deps.onStatus({ tone: "bad", text: `✗ Setup failed — ${why}` });
    return;
  }
  const manual = text(r.manual) ? `${text(r.manual)} ` : "";
  deps.onStatus({ tone: "ok", text: `✓ Set up. ${manual}RESTART the session to activate.` });
  const catalog = deps.loadCatalog ? await deps.loadCatalog() : null;
  const fresh = catalog?.find((x) => x.id === d.id);
  if (fresh) deps.onRefreshed?.(fresh);
  const now = fresh ?? d;
  if (now.hasAuth) await runAuth(deps, now);
}

/** One card's operation gate: `begin(deps)` starts an operation (Test, Set up, Sign in) and returns
 * its deps with onStatus/onOutput/onRefreshed bound to it; once a newer `begin` ran, those calls are
 * dropped. Requests and loadCatalog pass through (a superseded Set up still runs its later steps
 * and its catalog reload still updates the shared store; only the card writes are dropped).
 * `begin` clears the card's output (a card never shows the previous operation's output). */
export function makeOpGate() {
  let current = 0;
  return {
    /** @param {FlowDeps} deps @returns {FlowDeps} */
    begin(deps) {
      const token = ++current;
      const live = () => token === current;
      const { onOutput, onRefreshed } = deps;
      onOutput?.("");
      return {
        ...deps,
        onStatus: (s) => {
          if (live()) deps.onStatus(s);
        },
        onOutput: (t) => {
          if (live()) onOutput?.(t);
        },
        onRefreshed: (fresh) => {
          if (live()) onRefreshed?.(fresh);
        },
      };
    },
  };
}

/** The Save answer: the error line to show, or null to close.
 * @param {import("./agents-requests.js").RequestResult} r @returns {string | null} */
export function saveError(r) {
  const a = answer(r);
  if (!a) return SAVE_FAILED;
  const e = a.error;
  if (!e) return null;
  return typeof e === "string" ? e : JSON.stringify(e);
}

/** "Apply & restart" after its save: the same rule as Save — an error answer or a failed save
 * request shows its text and nothing restarts (a failed save never restarts); otherwise
 * restart. @param {import("./agents-requests.js").RequestResult} saveResult
 * @returns {{ kind: "error", text: string } | { kind: "restart" }} */
export function restartPlan(saveResult) {
  const text = saveError(saveResult);
  return text === null ? { kind: "restart" } : { kind: "error", text };
}
