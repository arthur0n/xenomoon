// What a Settings agent card shows for Test, Sign in and Set up (portal.js testAgent, runAgentAuth,
// runAgentSetup) and the Save outcome (settings.js save), with the old page's texts. Requests and
// the catalog load are injected; the card owns its state through onStatus/onOutput. No React here.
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

/** A JSON object answer, else null (the old page's `r.x` on a non-object threw into its catch).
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

/** The vendor sign-in; `force` opens the browser even when signed in.
 * @param {FlowDeps} deps @param {AgentDescriptor} d @param {boolean} force */
export async function runAuth(deps, d, force) {
  deps.onStatus({ tone: "pending", text: `Checking ${d.label} sign-in…` });
  const r = answer(await deps.requests.auth(d.id, force));
  if (!r) {
    deps.onStatus({ tone: "bad", text: "✗ Sign-in request failed — is the UI server up to date?" });
    return;
  }
  deps.onOutput?.((text(r.output) ?? "").trim());
  if (r.opened) {
    deps.onStatus({
      tone: "ok",
      text: "→ Sign-in opened in your browser. Finish there, then Test.",
    });
  } else if (r.authed) {
    deps.onStatus({ tone: "ok", text: "✓ Already signed in. RESTART the session to activate." });
  } else {
    const why = text(r.error) ?? "see the output below";
    deps.onStatus({ tone: "bad", text: `✗ Sign-in check failed — ${why}` });
  }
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
  if (now.hasAuth) await runAuth(deps, now, false);
}

/** One card's operation gate: `begin(deps)` starts an operation (Test, Set up, Sign in) and returns
 * its deps with onStatus/onOutput/onRefreshed bound to it; once a newer `begin` ran, those calls are
 * dropped. Requests and loadCatalog pass through (a superseded Set up still runs its later steps
 * and its catalog reload still updates the shared store; only the card writes are dropped).
 * `begin` clears the card's output (the old page kept the previous operation's output). */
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
  if (!a) return "Save failed — restart the UI server (npm start) and try again.";
  const e = a.error;
  if (!e) return null;
  return typeof e === "string" ? e : JSON.stringify(e);
}

/** "Apply & restart" after its save: the same rule as Save — an error answer or a failed save
 * request shows its text and nothing restarts (the old page restarted regardless); otherwise
 * restart. @param {import("./agents-requests.js").RequestResult} saveResult
 * @returns {{ kind: "error", text: string } | { kind: "restart" }} */
export function restartPlan(saveResult) {
  const text = saveError(saveResult);
  return text === null ? { kind: "restart" } : { kind: "error", text };
}
