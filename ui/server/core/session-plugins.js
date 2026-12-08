// Pure resolution of a session's local-plugin list — the testable seam of buildMakeQuery's
// plugin gating (see session-plugins.test.js). Lives beside session.js (extracted to keep it
// under its line cap).
import { existsSync } from "node:fs";

/** The xenomoon framework plugin ALWAYS loads; the project's domain plugin
 * (`domains/<name>/plugin/`, read in place, its hooks with it) follows when its folder exists;
 * the OPTIONAL Codex reviewer is appended only when enabled AND vendored on disk. Gating is
 * array inclusion (the SDK has no per-plugin enable flag, and `plugins` only accepts
 * `{ type: "local" }`) — the general pattern for any future optional plugin: append its entry
 * behind its own gate.
 * @param {{ baseDir: string, domainDir: string, codexEnabled: boolean, codexDir: string }} p
 * @returns {import("@anthropic-ai/claude-agent-sdk").SdkPluginConfig[]} */
export function resolveSessionPlugins({ baseDir, domainDir, codexEnabled, codexDir }) {
  /** @type {import("@anthropic-ai/claude-agent-sdk").SdkPluginConfig[]} */
  const plugins = [{ type: "local", path: baseDir, skipMcpDiscovery: true }];
  if (existsSync(domainDir)) {
    plugins.push({ type: "local", path: domainDir, skipMcpDiscovery: true });
  }
  if (codexEnabled && existsSync(codexDir)) {
    plugins.push({ type: "local", path: codexDir, skipMcpDiscovery: true });
  }
  return plugins;
}

/** The plugin folders a session mounts as extra working roots (`additionalDirectories`): the
 * framework plugin always, the domain plugin only when its folder exists.
 * @param {string} baseDir @param {string} domainDir @returns {string[]} */
export function resolveSessionRoots(baseDir, domainDir) {
  return existsSync(domainDir) ? [baseDir, domainDir] : [baseDir];
}
