// What op "flow" reads before a move makes any side effect (moved out of tasks-store.js, file-size
// limit): the asks a wait card shows, and the How far stop a move into Contract saves (#278).
import { PROJECT_DIR } from "../../core/config.js";
import { packageAskOf, withPackageAsk } from "./tasks-store.wait.package.js";
import { adoptAskOf, withAdoptAsk } from "./tasks-store.wait.adopt.js";
import { withAcceptKnown } from "./tasks-store.wait.accept.js";
import { recordsAskOf, withRecordsAsk } from "./tasks-store.wait.records.js";
import { withPartsAsk } from "./tasks-store.wait.parts.js";
import { readBuildOutside } from "../../../lib/project-settings.js";
import { contractEntry } from "./tasks-store.howfar.js";

/** @typedef {import("../../../lib/types.js").Task} Task */

/** The asks a wait card shows, read before the step is left: a worker's package change for the
 * owner's yes or no (#179), the open pull requests citing the issue for the adopt card (#221),
 * known problems for the owner to accept (#240). With them the stop a move into Contract saves,
 * read here before any reopen on GitHub (#278, contractEntry: `entry`, null for any other move).
 * `error` refuses the move; else `keep` puts the asks on the moved list (each only on its own wait).
 * @param {Task[]} list @param {Parameters<typeof import("./tasks-store.js").applyTaskOp>[0]} op
 * @param {import("./publish-check.js").PublishDeps} [publishDeps]
 * @returns {{ error: string } | { keep: (moved: Task[]) => Task[], entry: import("./tasks-store.howfar.js").ContractStop | null }} */
export function cardAsks(list, op, publishDeps) {
  const pkg = packageAskOf(list, op, PROJECT_DIR);
  if (pkg && "error" in pkg) return pkg;
  const adopt = adoptAskOf(list, op, PROJECT_DIR, publishDeps);
  if (adopt && "error" in adopt) return adopt;
  // A record change (#333): built outside the hub, its card opens from Proof only.
  const rec = recordsAskOf(list, op, op.records === undefined ? false : readBuildOutside(PROJECT_DIR)); // prettier-ignore
  if (rec && "error" in rec) return rec;
  const entry = contractEntry(list, op);
  if (entry && "error" in entry) return entry;
  /** @param {Task[]} moved */
  const keep = (moved) => {
    const withPkg = pkg ? withPackageAsk(moved, op.issue, pkg.ask) : moved;
    const withAdopt = adopt ? withAdoptAsk(withPkg, op.issue, adopt.ask) : withPkg;
    const withRec = rec ? withRecordsAsk(withAdopt, op.issue, rec.ask) : withAdopt;
    // The parts card (#345): only the publish tool sends `_parts`, with its move to the wait.
    const withParts = op._parts && op.issue !== undefined ? withPartsAsk(withRec, op.issue, op._parts) : withRec; // prettier-ignore
    return op.accept === true ? withAcceptKnown(withParts, op.issue) : withParts;
  };
  return { keep, entry };
}
