// The page-level notices above the list: connecting, reconnecting (the last rows stay, marked as
// possibly old), no projects yet (how one is added, README.md "Quick start"), and the hub's own
// read errors from the snapshot, each in words, and the last Mac check with its report link (#260),
// in its own guard.

import { errorText, errorsTitle } from "../../../../lib/hub-notice-text.js";
import { PartGuard } from "../../components/PartGuard.jsx";

/** @typedef {import("./hub-api.js").HubSnapshot} HubSnapshot */

/** @param {{ errors: unknown[] }} props */
function HubErrors({ errors }) {
  return (
    <section className="notice notice-error" aria-labelledby="hub-errors">
      <h2 id="hub-errors" className="notice-title">
        {errorsTitle(errors.length)}
      </h2>
      <p className="notice-text">
        Projects from the last good copy are shown; fix the file to update them.
      </p>
      <ul className="error-list">
        {errors.map((err, i) => (
          <li key={i} className="mono">
            {errorText(err)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function NoProjects() {
  return (
    <section className="empty" aria-labelledby="no-projects">
      <h2 id="no-projects" className="empty-title">
        No projects yet
      </h2>
      <p className="empty-text">Add one from inside an install folder, then it shows here:</p>
      <pre className="empty-cmd">
        <code>npm run install-project -- &lt;project folder&gt;</code>
      </pre>
    </section>
  );
}

/** The words after the date. @param {import("./hub-api.js").MacCheckView} check @returns {string} */
function macCheckWords({ state, news, code }) {
  if (state === "failed") return "the check failed";
  const points =
    state === "ok" ? "no new points" : `${news} new ${news === 1 ? "point" : "points"}`;
  if (code === undefined) return points;
  return `${points}; framework code: ${code ? `${code} new ${code === 1 ? "hole" : "holes"}` : "no new holes"}`;
}

/** The last Mac check (#260): its date and result, and the link to the full report.
 * @param {{ check: import("./hub-api.js").MacCheckView }} props */
export function MacCheckLine({ check }) {
  const date = check.checkedAt.slice(0, 10);
  return (
    <p
      className={
        check.state === "ok" && !check.code ? "notice mac-check" : "notice notice-warn mac-check"
      }
    >
      <strong>{`Mac check, ${date}: ${macCheckWords(check)}`}</strong>{" "}
      <a href="/api/hub/mac-check" target="_blank" rel="noreferrer">
        Read the report
      </a>
    </p>
  );
}

/** @param {{ snapshot: HubSnapshot | null }} props */
export default function HubNotices({ snapshot }) {
  const live = snapshot?.connection === "live";
  return (
    <>
      <div role="status" className="status-region">
        {!snapshot && <p className="notice">Connecting to the hub…</p>}
        {snapshot?.connection === "reconnecting" && (
          <p className="notice notice-warn">
            <strong>Reconnecting to the hub.</strong>{" "}
            {snapshot.rows.length
              ? "The list below is the last one received and may be out of date."
              : "No list has been received yet."}
          </p>
        )}
      </div>
      {snapshot && snapshot.errors.length > 0 && <HubErrors errors={snapshot.errors} />}
      {snapshot?.macCheck && (
        <PartGuard part="Mac check line">
          <MacCheckLine check={snapshot.macCheck} />
        </PartGuard>
      )}
      {live && snapshot.rows.length === 0 && <NoProjects />}
    </>
  );
}
