// Where the plugin folders are: the framework's own tree and one domain pack's. The only module
// that builds these paths (npm run check:plugin-paths refuses any other); a leaf with no imports
// of ours, so domain-resolver.js and project-domain.js can both use it without a cycle.
import path from "node:path";

/** The framework's one capability tree. @param {string} frameworkDir @returns {string} */
export function frameworkPluginDir(frameworkDir) {
  return path.join(frameworkDir, "plugin");
}

/** One domain pack's plugin folder (`domains/<pack>/plugin`). `name` is the pack folder name.
 * @param {string} frameworkDir @param {string} name @returns {string} */
export function domainPluginDirOf(frameworkDir, name) {
  return path.join(frameworkDir, "domains", name, "plugin");
}
