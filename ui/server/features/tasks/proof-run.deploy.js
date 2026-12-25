// Is the deploy of an issue finished (#241)? The hub asks before it starts a hub-built proof:
// the same `issuekit deploy-check <issue#>` the Publish deploy part reads (publish-parts.after.js),
// whose exit 0 is "deployed". A way of working with no `live` point on its route has no deploy to
// wait for; with no recorded way (or one that cannot be read) there is none known either.
import { readWaysOfWorking } from "../../../lib/ways-of-working.js";
import { stopRoute } from "../../../lib/stop-points.js";
import { ISSUEKIT } from "../../core/config.js";
import { defaultRun } from "../../mcp-tools/publish-parts.io.js";

/** @typedef {import("../../mcp-tools/publish-parts.io.js").Run} Run */

/** The deploy reader of `projectDir`: resolves true when the issue's deploy is finished.
 * @param {string} projectDir @param {{ run?: Run, ways?: typeof readWaysOfWorking }} [deps]
 * @returns {(issue: string) => Promise<boolean>} */
export function deployedOf(projectDir, deps = {}) {
  const run = deps.run ?? defaultRun;
  const readWays = deps.ways ?? readWaysOfWorking;
  return async (issue) => {
    let ways;
    try {
      ways = readWays(projectDir);
    } catch {
      ways = null;
    }
    if (!ways || !stopRoute(ways).includes("live")) return true;
    const r = await run(process.execPath, [ISSUEKIT, "deploy-check", issue], { cwd: projectDir });
    return r.code === 0;
  };
}
