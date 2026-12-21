// Which Hermes brain and gateway this install uses.
//
// The hub has ONE Hermes profile and ONE gateway (`HUB_HERMES` in
// `integrations/hermes/hermes-profile.js`), shared by every project and every domain. Nothing
// here derives a profile or a port from the domain or the install.
import { HUB_HERMES, portFromUrl } from "../integrations/hermes/hermes-profile.js";

/** This install's Hermes identity: which brain, and which gateway.
 *
 * Precedence: an explicit flag, then what this install already saved (so nothing existing is
 * moved underneath it), then the hub's one profile and port.
 * @param {{ flagProfile?: string, flagPort?: string,
 *   saved?: { profile?: string, apiUrl?: string | null } }} opts
 * @returns {{ profile: string, port: string }} */
export function resolveInstallIdentity(opts) {
  const profile = opts.flagProfile ?? opts.saved?.profile ?? HUB_HERMES.profile;
  const port = opts.flagPort ?? String(portFromUrl(opts.saved?.apiUrl) ?? HUB_HERMES.port);
  return { profile, port };
}
