// `npm run hermes:setup -- --reset`: unlink THIS install from Hermes. The hub has one Hermes
// profile shared by every project, so the reset touches only this install's `hermes` block in
// its `.xenomoon.json`. The shared profile's files stay as they are: API_SERVER_* in its .env,
// platform_toolsets.api_server in its config.yaml, its SOUL.md and its mcp entries — another
// project of the hub still uses them.
import path from "node:path";
import { existsSync } from "node:fs";
import { updateInstallConfig } from "../../../lib/install-config.js";

/** Remove the `hermes` block from the install's .xenomoon.json (via updateInstallConfig, from
 * the file as read for this write), leaving every other field intact.
 * @param {string} frameworkDir @param {(line: string) => void} [log]
 * @returns {{ ok: true } | { error: string }} */
export function resetInstallHermes(frameworkDir, log = console.log) {
  const configFile = path.join(frameworkDir, ".xenomoon.json");
  const CLEAN = "no hermes block";
  const res = updateInstallConfig(frameworkDir, ({ hermes, ...rest }) =>
    hermes === undefined ? { refuse: CLEAN } : { next: rest },
  );
  if (!("error" in res)) log(`✓ Removed hermes block from ${configFile}`);
  else if (res.error !== CLEAN) return { error: res.error };
  else if (existsSync(configFile)) log("• .xenomoon.json has no hermes block (already clean).");
  else log("• No .xenomoon.json — nothing to unwire.");
  log("(The hub's shared Hermes profile is untouched: other projects still use it.)");
  return { ok: true };
}
