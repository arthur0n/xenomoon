// The header's Go idle all and Continue all (#168): one request to the hub for every row that is on
// (hub-api.js pauseAll); the button is busy while it runs, blocked while the page is reconnecting, and
// a refusal (the rows that did not go idle, each with its reason) stays under it until the next success.
import { useState } from "react";

/** @typedef {ReturnType<typeof import("./hub-api.js").makeHubApi>} HubApi */
/** @typedef {"idle" | "continue"} PauseKind */

/** @type {Record<PauseKind, [string, string]>} [idle text, busy text] */
const TEXT = {
  idle: ["Go idle all", "Going idle…"],
  continue: ["Continue all", "Continuing…"],
};

/** @param {{ api: Pick<HubApi, "pauseAll">, stale: boolean }} props */
export default function HubPauseAll({ api, stale }) {
  const [busy, setBusy] = useState(/** @type {PauseKind | null} */ (null));
  const [problem, setProblem] = useState(/** @type {string | null} */ (null));

  /** @param {PauseKind} kind */
  const press = (kind) => {
    if (busy !== null || stale) return;
    setBusy(kind);
    void api
      .pauseAll(kind)
      .catch((/** @type {unknown} */ err) => ({
        ok: false,
        reason: err instanceof Error ? err.message : String(err),
      }))
      .then((res) => {
        setBusy(null);
        setProblem(res.ok ? null : res.reason);
      });
  };

  /** @param {PauseKind} kind */
  const button = (kind) => {
    const [idle, working] = TEXT[kind];
    const active = busy === kind;
    const blocked = busy !== null || stale;
    return (
      <button
        type="button"
        className={kind === "idle" ? "btn btn-quiet" : "btn"}
        data-control={`all-${kind}`}
        aria-busy={active || undefined}
        aria-disabled={blocked || undefined}
        onClick={() => {
          press(kind);
        }}
      >
        {active ? working : idle}
      </button>
    );
  };

  return (
    <div className="hub-bulk">
      {button("idle")}
      {button("continue")}
      {problem && (
        <p className="row-problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
